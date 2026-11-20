import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

export type Team = 'A' | 'B';
export type View = 'join' | 'host' | 'tv' | 'play' | 'watch';
export type Kind = 'host' | 'guest' | 'tv';
export type Auth = { kind: Kind; token: string };
export type Member = { id: string; name: string; team: Team | null };
export type Song = { id: string; title: string; bytes: number; duration: number; status: string };
export type Segment = { start: number; end: number; team: Team; singerId: string | null };
export type Room = {
  revision: number;
  version: number;
  round: number;
  matchId: string;
  phase: 'setup' | 'live' | 'voting' | 'results';
  names: Record<Team, string>;
  members: Member[];
  song: Song | null;
  segments: Segment[];
  plan: Segment[];
  anchor: {
    mode: 'arming' | 'playing' | 'stalled' | 'paused';
    pos: number;
    at: number;
    epoch: number;
  };
  crown: { team: Team; streak: number } | null;
  ballotEnds: number | null;
  finishedAt: number | null;
  finishReason: string | null;
  result: {
    counts: Record<Team, number>;
    percentages: Record<Team, number>;
    winner: Team | null;
    total: number;
  } | null;
};
type Device = { media: string | null; ready: boolean };
export type Presence = { tv: Device | null; members: Record<string, Device> };
type Packet = {
  room: Room;
  self: { matchId: string; voted: boolean; eligible: boolean };
  serverNow: number;
};
type Snapshot = Packet & { actor: { kind: Kind; id: string }; presence: Presence };
type Reply = { ok: boolean; error?: string; status?: number };
export const origin = (import.meta.env.VITE_API_ORIGIN || location.origin).replace(/\/+$/, '');
export const time = (ms: number) => {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const h = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
}
export const secret = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, '0')
  ).join('');
const credentialKey = (code: string, kind: Kind) => 'king-mic.v1.' + code + '.' + kind;
const storage = (kind: Kind) => (kind === 'tv' ? sessionStorage : localStorage);
export function saveAuth(code: string, a: Auth) {
  storage(a.kind).setItem(credentialKey(code, a.kind), a.token);
}
export function readAuth(code: string, kind: Kind): Auth | null {
  const token = storage(kind).getItem(credentialKey(code, kind));
  return token ? { kind, token } : null;
}
export class RequestError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}
export function libraryKey() {
  const key = 'king-mic.library-key';
  let token = localStorage.getItem(key);
  if (!token) {
    token = secret();
    localStorage.setItem(key, token);
  }
  return token;
}
export async function api<T>(path: string, auth?: Auth | null, body?: unknown): Promise<T> {
  const response = await fetch(origin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(auth?.kind === 'host' ? { 'X-Karaoke-Library': libraryKey() } : {}),
      ...(auth ? { Authorization: 'Bearer ' + auth.token, 'X-Karaoke-Role': auth.kind } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: 'no-store',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new RequestError(data.error || 'Server returned ' + response.status, response.status);
  return data as T;
}
export const pathFor = (code: string, tail: string) =>
  '/api/karaoke/' + encodeURIComponent(code) + '/' + tail;
export function elapsed(room: Room, now: number) {
  return Math.min(
    room.song?.duration ?? 0,
    room.anchor.pos +
      (room.anchor.mode === 'playing' ? Math.max(0, Math.min(6500, now - room.anchor.at)) : 0)
  );
}
export function useClock(interval = 200) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => set(Date.now()), interval);
    return () => clearInterval(id);
  }, [interval]);
  return now;
}
export function useRoom(code: string, auth: Auth) {
  const [data, setData] = useState<Packet | null>(null),
    [person, setPerson] = useState('');
  const [presence, setPresence] = useState<Presence>({ tv: null, members: {} });
  const [online, setOnline] = useState(false),
    [error, setError] = useState(''),
    [offset, setOffset] = useState(0);
  const [libraryVersion, changeLibrary] = useState(0),
    [attempt, retry] = useState(0);
  const socket = useRef<Socket | null>(null);
  const accept = useCallback((p: Packet) => {
    if (p?.room) setData((prev) => (prev && prev.room.revision > p.room.revision ? prev : p));
  }, []);
  const emit = useCallback(async <T>(name: string, payload: unknown): Promise<T> => {
    const s = socket.current;
    if (!s?.connected) throw Error('Reconnecting to the room. Try again when connected.');
    const response: Reply & T = await s.timeout(8000).emitWithAck(name, payload);
    if (!response.ok)
      throw new RequestError(response.error || 'Room request failed.', response.status || 409);
    return response;
  }, []);
  useEffect(() => {
    let alive = true,
      s: Socket | undefined,
      clockTimer: ReturnType<typeof setInterval> | undefined;
    let best = Infinity,
      samples = 0,
      ticks = 0;
    function clock(server: number, start: number) {
      const end = Date.now(),
        rtt = end - start;
      if (++samples % 6 === 0) best = Infinity;
      if (rtt <= best) {
        best = rtt;
        setOffset(server - (start + end) / 2);
      }
    }
    function install(d: Snapshot, start: number) {
      if (!alive) return;
      clock(d.serverNow, start);
      accept(d);
      setPerson(d.actor.id);
      setPresence(d.presence);
    }
    async function refresh() {
      if (!s?.connected) return;
      try {
        const t = Date.now();
        const d = await emit<Snapshot>('sync', {});
        if (alive && s.connected) {
          install(d, t);
          setOnline(true);
          setError('');
        }
      } catch (e) {
        if (alive) {
          setOnline(false);
          setError((e as Error).message);
        }
      }
    }
    const visible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    async function connect() {
      try {
        if (auth.kind === 'host') await api(pathFor(code, 'open'), auth, {});
        const t = Date.now(),
          d = await api<Snapshot>(pathFor(code, 'snapshot'), auth);
        if (!alive) return;
        install(d, t);
        s = io(origin + '/karaoke', {
          auth: { code, ...auth, ...(auth.kind === 'host' ? { libraryKey: libraryKey() } : {}) },
          autoConnect: false,
          transports: ['websocket', 'polling'],
          tryAllTransports: true,
        });
        socket.current = s;
        s.on('room', (p: Packet) => {
          if (alive) accept(p);
        });
        s.on('presence', (p) => {
          if (alive) setPresence(p);
        });
        s.on('media.ready', () => changeLibrary((x) => x + 1));
        s.on('access.closed', () => {
          setOnline(false);
          setData(null);
          setError('This room membership or display pairing has ended.');
        });
        s.on('retired', () => {
          setOnline(false);
          setError('Another TV took over. Use the host console to pair this screen again.');
        });
        s.on('connect', refresh);
        s.on('disconnect', () => setOnline(false));
        s.on('connect_error', (e) => {
          setOnline(false);
          setError(e.message);
        });
        s.connect();
        clockTimer = setInterval(async () => {
          if (!s?.connected) return;
          if (++ticks % 3 === 0) {
            await refresh();
            return;
          }
          try {
            const t = Date.now(),
              d = await emit<{ serverNow: number }>('clock', {});
            if (alive) clock(d.serverNow, t);
          } catch {}
        }, 10000);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    }
    setOnline(false);
    setError('');
    void connect();
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('orientationchange', refresh);
    return () => {
      alive = false;
      clearInterval(clockTimer);
      s?.disconnect();
      socket.current = null;
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('orientationchange', refresh);
    };
  }, [code, auth.kind, auth.token, attempt, accept, emit]);
  async function command(type: string, fields: Record<string, unknown> = {}) {
    if (!data || !online) throw Error('Wait for the room connection.');
    const p = {
      ...fields,
      type,
      key: uuid(),
      matchId: data.room.matchId,
      version: data.room.version,
    };
    let d: Packet;
    try {
      d = await emit<Packet>('command', p);
    } catch (e) {
      if (e instanceof RequestError || !socket.current?.connected) throw e;
      d = await emit<Packet>('command', p);
    }
    accept(d);
  }
  return {
    code,
    auth,
    data,
    person,
    presence,
    online,
    error,
    offset,
    emit,
    command,
    libraryVersion,
    retry: () => retry((n) => n + 1),
  };
}
export type Channel = ReturnType<typeof useRoom>;
export const message = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong. Try again.';

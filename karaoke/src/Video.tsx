import { useCallback, useEffect, useRef, useState } from 'react';
import { Volume2, RefreshCw, Play } from 'lucide-react';
import { api, pathFor, elapsed, message, type Channel, type Room } from './room';

const driftMs = Math.max(100, Math.min(1800, Number(import.meta.env.VITE_KARAOKE_DRIFT_MS) || 400));
let tvAudioEnabledOnPage = false;
export function SyncedVideo({ ch, leader }: { ch: Channel; leader: boolean }) {
  const video = useRef<HTMLVideoElement>(null),
    latest = useRef(ch);
  latest.current = ch;
  const [url, setUrl] = useState(''),
    [reload, setReload] = useState(0),
    [issue, setIssue] = useState('');
  const [blocked, setBlocked] = useState(false),
    [unlocked, setUnlocked] = useState(leader && tvAudioEnabledOnPage);
  const unlockedRef = useRef(leader && tvAudioEnabledOnPage),
    blockedRef = useRef(false),
    lastDevice = useRef('');
  const song = ch.data?.room.song,
    id = song?.id;
  const generation = useRef(''),
    sent = useRef({ at: 0, mode: '', epoch: -1, segment: -1 }),
    busy = useRef(false),
    trying = useRef(false);
  const autoRetry = useRef(0),
    mediaFault = useRef(false);
  useEffect(() => {
    let cancelled = false,
      timer: ReturnType<typeof setTimeout>;
    setUrl('');
    setIssue('');
    setBlocked(false);
    blockedRef.current = false;
    mediaFault.current = false;
    generation.current = '';
    if (!id) return;
    async function fetchUrl() {
      try {
        const c = latest.current;
        const result = await api<{ url: string; expiresAt: number }>(
          pathFor(c.code, 'media/' + id + '/url'),
          c.auth
        );
        if (cancelled) return;
        setUrl(result.url);
        timer = setTimeout(
          fetchUrl,
          Math.max(30000, result.expiresAt - (Date.now() + c.offset) - 45000)
        );
      } catch (e) {
        if (!cancelled) setIssue(message(e));
      }
    }
    void fetchUrl();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id, reload]);
  function playbackError() {
    mediaFault.current = true;
    if (autoRetry.current < Date.now() - 15000) {
      autoRetry.current = Date.now();
      setReload((n) => n + 1);
    } else
      setIssue(
        'This device could not play the video. Retry, or ask the host to use a compatible MP4.'
      );
  }
  const report = useCallback(
    async (mode: string, room: Room, v: HTMLVideoElement) => {
      if (!leader || busy.current || !latest.current.online) return;
      const now = Date.now(),
        epoch = room.anchor.epoch;
      const pos = Math.round(v.currentTime * 1000);
      const segment = room.segments.findIndex((s) => s.start <= pos && pos < s.end);
      if (
        sent.current.epoch === epoch &&
        sent.current.mode === mode &&
        sent.current.segment === segment &&
        now - sent.current.at < 2000
      )
        return;
      busy.current = true;
      sent.current = { at: now, mode, epoch, segment };
      try {
        await latest.current.emit('report', {
          matchId: room.matchId,
          epoch,
          mode,
          pos,
        });
      } catch {
        sent.current.at = 0;
      } finally {
        busy.current = false;
      }
    },
    [leader]
  );
  useEffect(() => {
    if (!id || !url) return;
    let disposed = false,
      deviceAt = 0,
      lastSeek = 0;
    generation.current = '';
    sent.current = { at: 0, mode: '', epoch: -1, segment: -1 };
    function drive() {
      const c = latest.current,
        r = c.data?.room,
        v = video.current;
      if (!r || !v || disposed) return;
      if (!c.online) {
        v.pause();
        return;
      }
      const loaded = v.readyState >= 2 && !v.error && !mediaFault.current;
      const ready = loaded && !blockedRef.current && (!leader || unlockedRef.current);
      const deviceKey = [id, ready].join('/');
      if (deviceKey !== lastDevice.current || Date.now() - deviceAt > 2500) {
        deviceAt = Date.now();
        lastDevice.current = deviceKey;
        void c.emit('device', { media: id, ready }).catch(() => {});
      }
      const live = r.phase === 'live',
        a = r.anchor,
        now = Date.now() + c.offset;
      const stale = !leader && a.mode === 'playing' && now - a.at > 6500;
      const target = elapsed(r, now) / 1000;
      const key = [r.matchId, a.epoch, url].join('/');
      const change = key !== generation.current;
      if (!v.readyState) return;
      if (
        change ||
        (!leader &&
          !v.seeking &&
          Date.now() - lastSeek > 650 &&
          Math.abs(v.currentTime - target) * 1000 > driftMs)
      ) {
        if (Math.abs(v.currentTime - target) > 0.035) {
          try {
            v.currentTime = target;
            lastSeek = Date.now();
          } catch {
            return;
          }
        }
        generation.current = key;
      }
      const want = live && (leader ? a.mode !== 'paused' : a.mode === 'playing' && !stale);
      if (!want) {
        if (!v.paused) v.pause();
        if (!mediaFault.current) setIssue(stale ? 'Waiting for the TV to reconnect.' : '');
        return;
      }
      if (v.ended) {
        if (leader) void report('ended', r, v);
        return;
      }
      if (leader && !unlockedRef.current) return;
      if (!blockedRef.current && v.paused && !trying.current) {
        trying.current = true;
        v.play()
          .catch((e) => {
            if (disposed || e.name === 'AbortError') return;
            if (e.name === 'NotAllowedError') {
              blockedRef.current = true;
              setBlocked(true);
            } else setIssue('Playback failed on this device. Tap Resync video.');
          })
          .finally(() => {
            trying.current = false;
          });
      }
      const stalled = !loaded || v.readyState < 3 || v.seeking || v.paused;
      if (!mediaFault.current && !blockedRef.current) setIssue(stalled ? 'Buffering…' : '');
      if (leader && !v.seeking) void report(stalled ? 'stalled' : 'playing', r, v);
    }
    const v = video.current;
    const events = ['playing', 'waiting', 'ended', 'seeked', 'canplay', 'loadedmetadata'];
    events.forEach((e) => v?.addEventListener(e, drive));
    const timer = setInterval(drive, 160);
    drive();
    return () => {
      disposed = true;
      v?.pause();
      clearInterval(timer);
      events.forEach((e) => v?.removeEventListener(e, drive));
    };
  }, [url, id, leader, report]);
  useEffect(
    () => () => {
      void latest.current.emit('device', { media: null, ready: false }).catch(() => {});
    },
    []
  );
  async function enable() {
    const v = video.current;
    if (!v) return;
    try {
      v.muted = !leader;
      await v.play();
      if (
        latest.current.data?.room.phase !== 'live' ||
        latest.current.data.room.anchor.mode === 'paused'
      )
        v.pause();
      if (leader) tvAudioEnabledOnPage = true;
      unlockedRef.current = true;
      setUnlocked(true);
      blockedRef.current = false;
      setBlocked(false);
      setIssue('');
    } catch (e) {
      setIssue(message(e));
    }
  }
  if (!id) return null;
  return (
    <div className="video-shell">
      <video
        ref={video}
        src={url || undefined}
        muted={!leader}
        playsInline
        preload="auto"
        controls={false}
        disablePictureInPicture
        onError={playbackError}
        aria-label={leader ? 'Shared karaoke video with sound' : 'Muted karaoke video'}
      />
      {((leader && !unlocked) || blocked) && url && (
        <div className="video-action">
          <button className="primary" onClick={enable}>
            {leader ? <Volume2 /> : <Play />}
            {leader ? 'Enable TV sound' : 'Enable video'}
          </button>
        </div>
      )}
      {issue && (
        <div className="video-notice" role="status">
          {issue}{' '}
          {issue !== 'Buffering…' && (
            <button
              className="text-button"
              onClick={() => {
                autoRetry.current = 0;
                setReload((n) => n + 1);
              }}
            >
              <RefreshCw size={14} /> Resync video
            </button>
          )}
        </div>
      )}
    </div>
  );
}

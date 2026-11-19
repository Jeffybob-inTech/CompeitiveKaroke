import { useEffect, useRef, useState } from 'react';
import {
  Monitor,
  Users,
  SlidersHorizontal,
  Play,
  Pause,
  Repeat2,
  SkipForward,
  Crown,
  Link2,
  Copy,
  ArrowRight,
  Check,
  ExternalLink,
  Square,
  Plus,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Library } from './Library';
import { JoinQR, Results, Timeline, Vote, useTurn, joinUrl } from './Shared';
import { api, pathFor, secret, time, message, type Channel, type Team, type Room } from './room';

type Act = (type: string, p?: Record<string, unknown>) => Promise<void>;
function TeamsEditor({ room, act, disabled }: { room: Room; act: Act; disabled: boolean }) {
  const [names, setNames] = useState(room.names);
  useEffect(() => setNames(room.names), [room.names.A, room.names.B]);
  return (
    <section className="card">
      <div className="section-title">
        <Users />
        <h2>Teams</h2>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act('names', names);
        }}
      >
        <div className="team-grid">
          {(['A', 'B'] as const).map((t) => (
            <label key={t} className={'team-card team-' + t}>
              <small>{t === 'A' ? 'Purple side' : 'Blue side'}</small>
              <input
                aria-label={'Name for team ' + t}
                value={names[t]}
                maxLength={24}
                onChange={(e) => setNames({ ...names, [t]: e.target.value })}
              />
            </label>
          ))}
        </div>
        {(names.A !== room.names.A || names.B !== room.names.B) && (
          <button disabled={disabled}>Save team names</button>
        )}
      </form>
      {!room.members.length && (
        <p className="muted">Share the room code to add singers and spectators.</p>
      )}
      {room.members.map((m) => (
        <label key={m.id} className="roster-row">
          <span className={'avatar team-' + (m.team || 'none')}>
            {m.name.slice(0, 1).toUpperCase()}
          </span>
          <b>{m.name}</b>
          <select
            aria-label={'Role for ' + m.name}
            disabled={disabled}
            value={m.team || ''}
            onChange={(e) => void act('assign', { player: m.id, team: e.target.value || null })}
          >
            <option value="">Spectator</option>
            <option value="A">{room.names.A}</option>
            <option value="B">{room.names.B}</option>
          </select>
        </label>
      ))}
    </section>
  );
}
function TurnsEditor({ room, act, disabled }: { room: Room; act: Act; disabled: boolean }) {
  const signature = JSON.stringify(room.plan.map((s) => s.end)),
    [cuts, setCuts] = useState<string[]>([]);
  useEffect(
    () => setCuts((JSON.parse(signature) as number[]).slice(0, -1).map((n) => String(n / 1000))),
    [signature]
  );
  const cutTimes = cuts.map((value) => Math.round(Number(value) * 1000));
  const duration = room.song?.duration ?? 0;
  const valid = cutTimes.every(
    (cut, index) =>
      cuts[index].trim() !== '' &&
      Number.isSafeInteger(cut) &&
      cut > (cutTimes[index - 1] ?? 0) &&
      cut < duration
  );
  const bounds = [0, ...cutTimes, duration];
  const gaps = bounds.slice(1).map((end, index) => end - bounds[index]);
  const largestGap = Math.max(...gaps);
  function addCut() {
    if (!valid || cuts.length >= 31 || largestGap < 2) return;
    const index = gaps.indexOf(largestGap);
    const next = [...cutTimes];
    next.splice(index, 0, bounds[index] + Math.floor(largestGap / 2));
    setCuts(next.map((ms) => String(ms / 1000)));
  }
  const preview = valid
    ? {
        ...room,
        segments: bounds.slice(1).map((end, index) => ({
          start: bounds[index],
          end,
          team: (index % 2 ? 'B' : 'A') as Team,
          singerId: null,
        })),
      }
    : room;
  return (
    <section className="card">
      <div className="section-title">
        <SlidersHorizontal />
        <h2>Turn timeline</h2>
      </div>
      <h3>{room.song?.title || 'Choose a song to set handoffs'}</h3>
      {room.song && (
        <>
          <Timeline room={preview} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act('timeline', { cuts: cuts.map((n) => Math.round(Number(n) * 1000)) });
            }}
          >
            <small>
              {cuts.length + 1} turns · {room.names.A} and {room.names.B} alternate
            </small>
            <div className="cuts">
              {cuts.map((v, i) => (
                <div key={i}>
                  <label>
                    Switch {i + 1} · sec
                    <input
                      aria-label={'Switch ' + (i + 1) + ' seconds'}
                      type="number"
                      required
                      disabled={disabled}
                      step=".001"
                      min=".001"
                      max={(room.song!.duration - 1) / 1000}
                      value={v}
                      onChange={(e) =>
                        setCuts(cuts.map((old, j) => (i === j ? e.target.value : old)))
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="text-button"
                    aria-label={'Remove switch ' + (i + 1)}
                    disabled={disabled || cuts.length <= 1}
                    onClick={() => setCuts(cuts.filter((_, index) => index !== i))}
                  >
                    <X size={14} />
                    Remove
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              disabled={disabled || !valid || cuts.length >= 31 || largestGap < 2}
              onClick={addCut}
            >
              <Plus size={16} />
              Add handoff
            </button>
            {!valid && (
              <p className="error" role="alert">
                Enter increasing switch times inside the song.
              </p>
            )}
            <button
              disabled={
                disabled ||
                !valid ||
                JSON.stringify(cuts.map((n) => Math.round(Number(n) * 1000))) ===
                  JSON.stringify(room.plan.slice(0, -1).map((s) => s.end))
              }
            >
              Save handoffs
            </button>
          </form>
        </>
      )}
    </section>
  );
}
function Pairing({ ch }: { ch: Channel }) {
  const [link, setLink] = useState(''),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState('');
  async function pair() {
    setBusy(true);
    setMsg('');
    try {
      const token = secret();
      await api(pathFor(ch.code, 'pair'), ch.auth, { token });
      setLink(location.origin + '/tv/' + ch.code + '#display=' + token);
    } catch (e) {
      setMsg(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMsg('Link copied.');
    } catch {
      setMsg(
        value === link
          ? 'Open the TV link here or scan its pairing code.'
          : 'Use the join code or scan the room QR.'
      );
    }
  }
  return (
    <section className="card access">
      <div className="section-title">
        <Monitor />
        <h2>Room & display</h2>
      </div>
      <div className="room-entry">
        <JoinQR code={ch.code} />
        <div>
          <small>Room code</small>
          <strong className="room-code">{ch.code}</strong>
          <button onClick={() => copy(joinUrl(ch.code))}>
            <Copy size={15} />
            Copy join link
          </button>
        </div>
      </div>
      <div className="pairing">
        <div className="section-title">
          <span className={'dot ' + (ch.presence.tv ? 'on' : '')} />
          <strong>{ch.presence.tv ? 'TV connected' : 'TV not paired'}</strong>
        </div>
        <button onClick={pair} disabled={busy || !ch.online}>
          <Link2 size={16} />
          {link || ch.presence.tv ? 'Pair another TV' : 'Pair a TV'}
        </button>
      </div>
      {link && (
        <div className="tv-invite">
          <div className="qr">
            <QRCodeSVG value={link} size={100} marginSize={2} title="Private TV pairing" />
          </div>
          <div>
            <small>Scan on the TV device</small>
            <a className="button" target="_blank" rel="noreferrer" href={link}>
              Open TV display <ExternalLink size={14} />
            </a>
            <button className="text-button" onClick={() => copy(link)}>
              Copy TV link
            </button>
          </div>
        </div>
      )}
      {msg && <small role="status">{msg}</small>}
    </section>
  );
}
function Controls({ ch, act, disabled }: { ch: Channel; act: Act; disabled: boolean }) {
  const room = ch.data!.room,
    { pos } = useTurn(room, ch.offset),
    [seek, setSeek] = useState('0');
  const singer = room.members.filter((m) => m.team);
  const ready = (id: string) =>
    ch.presence.members[id]?.media === room.song?.id && ch.presence.members[id]?.ready;
  const waiting = singer.filter((m) => !ready(m.id)),
    tv = Boolean(room.song && ch.presence.tv?.media === room.song.id && ch.presence.tv.ready);
  const both = (['A', 'B'] as Team[]).every((t) => singer.some((p) => p.team === t));
  if (room.phase === 'results')
    return (
      <section className="card">
        <div className="section-title">
          <Crown />
          <h2>Next match</h2>
        </div>
        <div className="button-row">
          <button
            className="primary"
            onClick={() => act('next', { format: 'rematch' })}
            disabled={disabled}
          >
            <Repeat2 />
            Run it back
          </button>
          <button disabled={disabled} onClick={() => act('next', { format: 'challenger' })}>
            New challenger <ArrowRight />
          </button>
        </div>
      </section>
    );
  if (room.phase === 'voting')
    return (
      <section className="card">
        <Vote ch={ch} spectator={false} />
        <button disabled={disabled} onClick={() => act('close')}>
          Close voting & reveal
        </button>
      </section>
    );
  if (room.phase === 'live')
    return (
      <section className="card">
        <div className="section-title">
          <SlidersHorizontal />
          <h2>Live controls</h2>
        </div>
        <h3>{room.song?.title}</h3>
        <Timeline room={room} pos={pos} />
        <p className="muted">
          {
            {
              playing: 'TV is playing',
              arming: 'Waiting for the TV',
              stalled: 'TV is buffering',
              paused: 'Paused by host',
            }[room.anchor.mode]
          }
        </p>
        <div className="button-row">
          <button
            className="primary"
            disabled={disabled}
            onClick={() => act(room.anchor.mode === 'paused' ? 'resume' : 'pause')}
          >
            {room.anchor.mode === 'paused' ? (
              <>
                <Play />
                Resume
              </>
            ) : (
              <>
                <Pause />
                Pause
              </>
            )}
          </button>
          <button disabled={disabled} onClick={() => act('switch')}>
            <SkipForward />
            Switch now
          </button>
          <button disabled={disabled} onClick={() => act('seek', { pos: 0 })}>
            <Repeat2 />
            Restart song
          </button>
        </div>
        <form
          className="seek-row"
          onSubmit={(e) => {
            e.preventDefault();
            void act('seek', { pos: Math.round(Number(seek) * 1000) });
          }}
        >
          <label>
            Seek to (seconds)
            <input
              type="number"
              min="0"
              max={((room.song?.duration || 1) - 1) / 1000}
              step=".001"
              required
              value={seek}
              onChange={(e) => setSeek(e.target.value)}
            />
          </label>
          <button disabled={disabled}>Seek</button>
        </form>
        <button className="finish" disabled={disabled} onClick={() => act('finish')}>
          <Square size={14} />
          Finish early & open voting
        </button>
      </section>
    );
  return (
    <section className="card go-live">
      <div className="section-title">
        <Play />
        <h2>Soundcheck</h2>
      </div>
      <div className="readiness">
        <span className={'dot ' + (tv ? 'on' : '')} />
        <span>
          {tv
            ? 'TV video and sound ready'
            : room.song
              ? 'Waiting for the TV to enable sound'
              : 'Choose a video'}
        </span>
      </div>
      <div className="readiness">
        <span className={'dot ' + (singer.length && !waiting.length ? 'on' : '')} />
        <span>
          {singer.length - waiting.length} of {singer.length} singers ready
        </span>
      </div>
      {waiting.length > 0 && <small>Waiting for {waiting.map((p) => p.name).join(', ')}.</small>}
      {!both && <small>Each team needs at least one singer.</small>}
      <button
        disabled={disabled || !tv || !both}
        className="primary wide"
        onClick={() => act('start', { allowUnready: waiting.length > 0 })}
      >
        <Play size={17} />
        {waiting.length ? 'Start anyway' : 'Start match'}
      </button>
    </section>
  );
}
export function Host({ ch }: { ch: Channel }) {
  const room = ch.data!.room,
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    lock = useRef(false);
  const act: Act = async (type, p = {}) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await ch.command(type, p);
    } catch (e) {
      setError(message(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const disabled = busy || !ch.online;
  return (
    <main className="main host">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Host console · Round {room.round}</p>
          <h1>
            {room.phase === 'setup'
              ? 'Set the stage.'
              : room.phase === 'results'
                ? 'The verdict.'
                : 'On the mic.'}
          </h1>
        </div>
        {room.crown && (
          <span className="crown-tag">
            <Crown size={17} />
            {room.names[room.crown.team]} · {room.crown.streak} wins
          </span>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="host-grid">
        <div className="stack">
          {room.phase === 'setup' ? (
            <>
              <TeamsEditor room={room} act={act} disabled={disabled} />
              <Library ch={ch} act={act} busy={disabled} />
              <TurnsEditor room={room} act={act} disabled={disabled} />
            </>
          ) : room.phase === 'results' ? (
            <Results room={room} />
          ) : (
            <section className="card">
              <div className="section-title">
                <Check />
                <h2>Match lineup</h2>
              </div>
              {room.members
                .filter((p) => p.team)
                .map((p) => (
                  <div className={'lineup team-' + p.team} key={p.id}>
                    <b>{p.name}</b>
                    <span>{p.team && room.names[p.team]}</span>
                  </div>
                ))}
            </section>
          )}
        </div>
        <div className="stack">
          <Controls ch={ch} act={act} disabled={disabled} />
          <Pairing ch={ch} />
        </div>
      </div>
    </main>
  );
}

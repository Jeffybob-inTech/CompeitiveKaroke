import { useRef, useState } from 'react';
import { Check, Crown, MicVocal, Radio, Users, Square } from 'lucide-react';
import { SyncedVideo } from './Video';
import { JoinQR, Teams, Timeline, Results, Vote, useTurn } from './Shared';
import { message, time, type Channel, type Team } from './room';

export function VoteScreen({ ch, spectator = false }: { ch: Channel; spectator?: boolean }) {
  const { room, self } = ch.data!,
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function vote(team: Team) {
    setBusy(true);
    setError('');
    try {
      await ch.command('vote', { team });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="main focus">
      <section className="card vote-card">
        <Vote ch={ch} spectator={spectator && self.eligible} />
        {self.voted ? (
          <div className="submitted">
            <Check />
            Your vote is in.
          </div>
        ) : spectator && self.eligible ? (
          <div className="team-grid">
            {(['A', 'B'] as Team[]).map((t) => (
              <button
                className={'vote-choice team-' + t}
                disabled={busy || !ch.online}
                key={t}
                onClick={() => vote(t)}
              >
                <Users />
                {room.names[t]}
              </button>
            ))}
          </div>
        ) : (
          <p className="muted">
            {spectator
              ? 'This ballot is for spectators who joined before voting opened.'
              : 'Spectators are voting on their phones.'}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
export function Audience({ ch }: { ch: Channel }) {
  const { room } = ch.data!;
  if (room.phase === 'results')
    return (
      <main className="main focus">
        <Results room={room} />
      </main>
    );
  if (room.phase === 'voting') return <VoteScreen ch={ch} spectator />;
  return (
    <main className="main focus">
      <section className="card audience">
        <span className="feature-icon">
          <Radio />
        </span>
        <p className="eyebrow">Spectator · Round {room.round}</p>
        <h1>In the crowd.</h1>
        <p>Voting opens when the song ends.</p>
        <Teams room={room} />
        {room.song && (
          <div className="now-song">
            <MicVocal size={18} />
            <strong>{room.song.title}</strong>
            <small>{time(room.song.duration)}</small>
          </div>
        )}
      </section>
    </main>
  );
}
export function Performance({ ch, leader = false }: { ch: Channel; leader?: boolean }) {
  const r = ch.data!.room,
    me = r.members.find((p) => p.id === ch.person),
    { pos, current, next, left } = useTurn(r, ch.offset);
  const [ending, setEnding] = useState(false),
    [endError, setEndError] = useState('');
  const endingRef = useRef(false);
  async function endSong() {
    if (endingRef.current) return;
    endingRef.current = true;
    setEnding(true);
    setEndError('');
    try {
      await ch.command('finish');
    } catch (error) {
      setEndError(message(error));
    } finally {
      endingRef.current = false;
      setEnding(false);
    }
  }
  const live = r.phase === 'live',
    team = me?.team || 'A';
  if (r.phase === 'results')
    return (
      <main className={'main ' + (leader ? 'tv-results' : 'focus')}>
        <Results room={r} />
      </main>
    );
  if (r.phase === 'voting') return <VoteScreen ch={ch} />;
  const status = live
    ? current?.team === team
      ? 'YOUR TURN'
      : next?.team === team
        ? 'UP NEXT'
        : 'WAITING'
    : 'WAITING';
  return (
    <main className={leader ? 'main tv' : 'main singer'}>
      {leader ? (
        <div className="tv-title">
          <div className="stage-team team-A">
            <span className="team-mark" />
            {r.names.A}
          </div>
          <div className="tv-brand">
            <Crown size={24} />
            King of the Mic
          </div>
          <div className="stage-team team-B">
            {r.names.B}
            <span className="team-mark" />
          </div>
        </div>
      ) : (
        <div className={'singer-status team-' + team}>
          <span className="eyebrow">{r.names[team]}</span>
          <h1 aria-live="polite">{status}</h1>
        </div>
      )}
      {leader && !live && (
        <section className="tv-lobby">
          <div>
            <p className="eyebrow">Karaoke battle · Lobby</p>
            <h1>Join the battle.</h1>
            <div className="large-code">{ch.code}</div>
            <p>
              {Object.keys(ch.presence.members).length} guests connected · Round {r.round}
            </p>
          </div>
          <JoinQR code={ch.code} />
        </section>
      )}
      <div className="stage-player" key={r.song?.id || 'no-song'}>
        {r.song ? (
          <SyncedVideo ch={ch} leader={leader} />
        ) : (
          <div className="standby">
            <MicVocal />
            <span>Waiting for the host to choose a song.</span>
          </div>
        )}
        {leader && live && current && pos - current.start < 700 && current.start > 0 && (
          <div className={'handoff team-' + current.team} key={current.start}>
            <MicVocal />
            {r.names[current.team]} is up
          </div>
        )}
      </div>
      {leader && live && current && (
        <div className={'live-status team-' + current.team}>
          <div>
            <MicVocal />
            <strong>{r.names[current.team]} is singing</strong>
          </div>
          <small>{next ? `${r.names[next.team]} up next · ${time(left)}` : 'Final turn'}</small>
        </div>
      )}
      {leader && r.song && <Timeline room={r} pos={pos} />}
      {leader && live && (
        <div style={{ display: 'grid', justifyItems: 'end', gap: 8, marginTop: 16 }}>
          <button className="finish" disabled={ending || !ch.online} onClick={endSong}>
            <Square size={16} />
            {ending ? 'Ending song…' : 'End song & vote'}
          </button>
          {endError && (
            <p className="error" role="alert">
              {endError}
            </p>
          )}
        </div>
      )}
      {!leader && (
        <small className="handoff-time">
          {live
            ? r.anchor.mode === 'paused'
              ? 'Paused by host'
              : r.anchor.mode === 'stalled' || r.anchor.mode === 'arming'
                ? 'Waiting for the TV…'
                : next
                  ? 'Switch in ' + time(left)
                  : 'Final turn'
            : 'Your video will start with the TV.'}
        </small>
      )}
      {leader && !live && <Teams room={r} />}
    </main>
  );
}

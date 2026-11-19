import { Crown, MicVocal, Radio, Users, Trophy } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { elapsed, time, useClock, type Channel, type Room } from './room';
export const joinUrl = (code: string) => location.origin + '/join/' + code;
export function Header({ code, role }: { code?: string; role?: string }) {
  return (
    <header className="header">
      <a className="brand" href="/" aria-label="King of the Mic home">
        <span className="brand-icon">
          <MicVocal size={20} />
        </span>
        King of the Mic<span className="brand-dot">.</span>
      </a>
      {code && (
        <div className="header-room">
          <span>{role}</span>
          <b>{code}</b>
        </div>
      )}
    </header>
  );
}
export function JoinQR({ code }: { code: string }) {
  return (
    <div className="qr">
      <QRCodeSVG
        value={joinUrl(code)}
        size={132}
        marginSize={2}
        level="M"
        title={'Join room ' + code}
      />
    </div>
  );
}
export function Teams({ room }: { room: Room }) {
  return (
    <div className="team-grid">
      {(['A', 'B'] as const).map((t) => (
        <div className={'team-card team-' + t} key={t}>
          <Users size={18} />
          <strong>{room.names[t]}</strong>
          <small>
            {room.members
              .filter((p) => p.team === t)
              .map((p) => p.name)
              .join(', ') || 'Waiting for singers'}
          </small>
        </div>
      ))}
    </div>
  );
}
export function Timeline({ room, pos = 0 }: { room: Room; pos?: number }) {
  if (!room.song) return null;
  const d = room.song.duration;
  return (
    <div className="timeline">
      <div className="track" aria-label={'Turn timeline, ' + room.segments.length + ' segments'}>
        {room.segments.map((s) => (
          <span
            className={'seg team-' + s.team}
            key={s.start}
            style={{ flexGrow: s.end - s.start }}
            title={room.names[s.team] + ' · ' + time(s.start) + '–' + time(s.end)}
          />
        ))}
        <i style={{ left: Math.min(100, (pos / d) * 100) + '%' }} />
      </div>
      <div className="time">
        <span>{time(pos)}</span>
        <span>−{time(d - pos)}</span>
      </div>
    </div>
  );
}
export function Results({ room }: { room: Room }) {
  const r = room.result;
  if (!r) return null;
  const title = r.winner
    ? room.names[r.winner] + ' wins!'
    : r.total
      ? 'It’s a tie.'
      : 'No votes cast.';
  return (
    <section className="results card">
      <div className="result-icon">{r.winner ? <Crown /> : <Trophy />}</div>
      <p className="eyebrow">Round {room.round} results</p>
      <h1>{title}</h1>
      <p>
        {r.winner
          ? `${r.total} ${r.total === 1 ? 'spectator vote' : 'spectator votes'} · ${room.crown?.streak}–win streak`
          : r.total
            ? 'Both teams earned the same number of votes.'
            : 'The crown stays where it was.'}
      </p>
      {(['A', 'B'] as const).map((t) => (
        <div key={t} className={'vote-bar team-' + t}>
          <div>
            <strong>{room.names[t]}</strong>
            <b>{r.percentages[t]}%</b>
          </div>
          <div className="bar">
            <i style={{ width: r.percentages[t] + '%' }} />
          </div>
          <small>
            {r.counts[t]} {r.counts[t] === 1 ? 'vote' : 'votes'}
          </small>
        </div>
      ))}
    </section>
  );
}
export function Vote({ ch, spectator }: { ch: Channel; spectator: boolean }) {
  const room = ch.data!.room,
    now = useClock() + ch.offset;
  const left = Math.max(0, Math.ceil(((room.ballotEnds || 0) - now) / 1000));
  return (
    <div className="vote-intro">
      <span className="feature-icon">
        <Radio />
      </span>
      <p className="eyebrow">Round {room.round} · Crowd vote</p>
      <h1>{spectator ? 'Who owned the mic?' : 'The crowd decides.'}</h1>
      <p>{left ? `Voting closes in ${left}s.` : 'Closing the ballot…'}</p>
    </div>
  );
}
export function useTurn(room: Room, offset: number) {
  const now = useClock() + offset,
    pos = elapsed(room, now),
    i = room.segments.findIndex((s) => pos >= s.start && pos < s.end);
  const current = room.segments[i] || room.segments.at(-1),
    next = i >= 0 ? room.segments[i + 1] : undefined;
  return { pos, current, next, left: current ? Math.max(0, current.end - pos) : 0 };
}

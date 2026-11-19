import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, Crown, MicVocal, Radio, Users, Ticket, Monitor } from 'lucide-react';
import { Header } from './Shared';
import { Host } from './Host';
import { Audience, Performance } from './Screens';
import {
  api,
  pathFor,
  readAuth,
  saveAuth,
  secret,
  useRoom,
  RequestError,
  message,
  type Auth,
  type View,
  type Team,
} from './room';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-600.css';
import '@fontsource/dm-sans/latin-700.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './style.css';

const go = (view: View, code: string) =>
  location.assign('/' + view + '/' + encodeURIComponent(code));
function Home() {
  const [code, setCode] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [requiresSecret, askSecret] = useState(false),
    [pass, setPass] = useState('');
  async function create(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const h = pass ? { kind: 'host' as const, token: pass } : undefined;
      const d = await api<{ game: { joinCode: string }; adminToken: string }>('/api/games', h, {});
      const a: Auth = { kind: 'host', token: d.adminToken };
      saveAuth(d.game.joinCode, a);
      go('host', d.game.joinCode);
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) {
        askSecret(true);
        setError(
          pass
            ? 'The room creation password was declined.'
            : 'Enter the server’s room creation password.'
        );
      } else setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Header />
      <main className="landing">
        <section className="poster">
          <div className="poster-art" aria-hidden="true" />
          <div className="poster-type">
            <p className="eyebrow">
              <MicVocal size={17} />
              Team karaoke
            </p>
            <h1>
              King of
              <br />
              <em>the Mic.</em>
            </h1>
            <p>Trade verses with the other team. The crowd votes on who keeps the crown.</p>
          </div>
          <div className="poster-foot">
            <div className="wave" aria-hidden="true">
              {[8, 17, 26, 13, 33, 42, 25, 14, 32, 20, 9, 18, 7].map((h, i) => (
                <i style={{ height: h }} key={i} />
              ))}
            </div>
            <Crown size={25} />
          </div>
        </section>
        <div className="entry">
          <span className="feature-icon">
            <Ticket />
          </span>
          <h2>Join a battle</h2>
          <p>Enter the code on the TV to sing or vote.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              go('join', code.trim().toUpperCase());
            }}
          >
            <label>
              Room code
              <input
                className="code-input"
                aria-label="Room code"
                placeholder="ABCD"
                minLength={4}
                maxLength={8}
                pattern="[A-Z0-9]{4,8}"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                required
              />
            </label>
            <button className="primary wide" type="submit">
              Join room <ArrowRight />
            </button>
          </form>
          <div className="host-entry">
            <h3>Hosting tonight?</h3>
            <form onSubmit={create}>
              {requiresSecret && (
                <label>
                  Creation password
                  <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} />
                </label>
              )}
              <button className="secondary wide" disabled={busy}>
                <Crown size={17} />
                {busy ? 'Creating room…' : 'Host a battle'}
              </button>
            </form>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
      </main>
    </>
  );
}
function Join({ code, onJoined }: { code: string; onJoined: (a: Auth) => void }) {
  const [name, setName] = useState(''),
    [team, setTeam] = useState<Team | null>('A'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const a = readAuth(code, 'guest') || { kind: 'guest' as const, token: secret() };
      saveAuth(code, a);
      await api(pathFor(code, 'join'), a, { name, team });
      onJoined(a);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Header code={code} role="Join" />
      <main className="main focus">
        <section className="card join-card">
          <p className="eyebrow">Room {code}</p>
          <h1>Pick your side.</h1>
          <form onSubmit={submit}>
            <label>
              Your name
              <input
                maxLength={16}
                required
                value={name}
                placeholder="Name on the TV"
                autoComplete="nickname"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <fieldset>
              <legend>Join as</legend>
              {(
                [
                  ['A', 'Purple-side singer'],
                  ['B', 'Blue-side singer'],
                  [null, 'Spectator'],
                ] as const
              ).map(([t, label]) => (
                <label
                  key={label}
                  className={
                    'role-option team-' + (t || 'none') + ' ' + (team === t ? 'selected' : '')
                  }
                >
                  {t ? <Users /> : <Radio />}
                  <span>{label}</span>
                  <input
                    type="radio"
                    name="side"
                    checked={team === t}
                    onChange={() => setTeam(t)}
                  />
                </label>
              ))}
            </fieldset>
            <button className="primary wide" disabled={busy || !name.trim()}>
              {busy ? 'Joining…' : 'Join battle'} <ArrowRight />
            </button>
          </form>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </section>
      </main>
    </>
  );
}
function HostGate({ code, onOpen }: { code: string; onOpen: (a: Auth) => void }) {
  const [token, setToken] = useState(readAuth(code, 'host')?.token || ''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function open(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const a: Auth = { kind: 'host', token: token.trim() };
      await api(pathFor(code, 'open'), a, {});
      saveAuth(code, a);
      onOpen(a);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Header code={code} role="Host" />
      <main className="main focus">
        <form className="card" onSubmit={open}>
          <h1>Host access.</h1>
          <label>
            Room admin token
            <input
              type="password"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <button className="primary" disabled={busy}>
            Open host console
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      </main>
    </>
  );
}
function Connected({
  code,
  view,
  auth,
  onJoin,
}: {
  code: string;
  view: View;
  auth: Auth;
  onJoin: () => void;
}) {
  const ch = useRoom(code, auth),
    r = ch.data?.room,
    me = r?.members.find((m) => m.id === ch.person);
  const current = view === 'host' || view === 'tv' ? view : me?.team ? 'play' : 'watch';
  useEffect(() => {
    if (r && view !== 'host' && view !== 'tv')
      history.replaceState(null, '', '/' + current + '/' + code);
  }, [Boolean(r), view, current, code]);
  return (
    <>
      <Header
        code={code}
        role={
          { host: 'Host console', play: 'Singer', watch: 'Spectator', tv: 'TV display' }[current]
        }
      />
      {!ch.online && (
        <div className="connection" role="status">
          {ch.error || 'Connecting to the room…'}{' '}
          {ch.error && (
            <>
              <button onClick={ch.retry}>Retry connection</button>
              {auth.kind !== 'tv' && (
                <button onClick={onJoin}>
                  {auth.kind === 'host' ? 'Enter host token' : 'Join room'}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {!r ? null : current === 'host' ? (
        <Host ch={ch} />
      ) : current === 'tv' ? (
        <Performance ch={ch} leader />
      ) : current === 'play' ? (
        <Performance ch={ch} />
      ) : (
        <Audience ch={ch} />
      )}
    </>
  );
}
function RoomPage({ code, view }: { code: string; view: View }) {
  const kind = view === 'host' ? 'host' : view === 'tv' ? 'tv' : 'guest';
  const [auth, setAuth] = useState<Auth | null>(() => readAuth(code, kind)),
    [gate, setGate] = useState(false);
  const connected = (a: Auth) => {
    setAuth(a);
    setGate(false);
  };
  if (view === 'host' && (!auth || gate)) return <HostGate code={code} onOpen={connected} />;
  if (view === 'tv' && !auth)
    return (
      <>
        <Header code={code} role="TV display" />
        <main className="main focus">
          <div className="card">
            <Monitor />
            <h1>Pair this TV.</h1>
            <p>Open “Pair a TV” in the host console, then use that link on this screen.</p>
          </div>
        </main>
      </>
    );
  if (!auth || gate) return <Join code={code} onJoined={connected} />;
  return <Connected code={code} view={view} auth={auth} onJoin={() => setGate(true)} />;
}
function App() {
  const match = location.pathname.match(/^\/(join|host|tv|play|watch)\/([a-z0-9]{4,8})\/?$/i);
  if (!match) return <Home />;
  return <RoomPage code={match[2].toUpperCase()} view={match[1] as View} />;
}
const tvRoute = location.pathname.match(/^\/tv\/([a-z0-9]{4,8})\/?$/i);
if (tvRoute) {
  const token = new URLSearchParams(location.hash.slice(1)).get('display');
  if (token) {
    saveAuth(tvRoute[1].toUpperCase(), { kind: 'tv', token });
    history.replaceState(null, '', location.pathname);
  }
}
createRoot(document.getElementById('root')!).render(<App />);

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { io as connect } from 'socket.io-client';
import { createFixture } from './storage-fixture.mjs';
import { createKaraoke } from '../../server/karaoke/transport.js';
import { hashToken } from '../../server/utils/tokens.js';
const serverRequire = createRequire(new URL('../../server/package.json', import.meta.url));
const express = serverRequire('express'),
  { Server } = serverRequire('socket.io');
const token = () => randomBytes(32).toString('hex');
test('room routes and sockets enforce scoped credentials, host commands, leader acknowledgments, private ballots and replay', async () => {
  const fixture = await createFixture(),
    sockets = [];
  process.env.SUPABASE_URL = fixture.url;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-test-service';
  const { store } = await import('../../server/karaoke/store.js');
  const app = express();
  app.use(express.json());
  const server = createServer(app),
    io = new Server(server);
  app.use('/api/karaoke', createKaraoke(io, store));
  app.use((e, _req, res, _next) => res.status(e.status || 500).json({ error: e.message }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const host = { kind: 'host', token: token() },
    display = { kind: 'tv', token: token() },
    a = { kind: 'guest', token: token() },
    b = { kind: 'guest', token: token() },
    v = { kind: 'guest', token: token() };
  const http = async (tail, auth, body, code = 'TEST') =>
    fetch(`${origin}/api/karaoke/${code}/${tail}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: 'Bearer ' + auth.token,
        'x-karaoke-role': auth.kind,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  async function socket(auth, code = 'TEST') {
    const s = connect(origin + '/karaoke', {
      auth: { ...auth, code },
      forceNew: true,
      reconnection: false,
    });
    sockets.push(s);
    await new Promise((resolve, reject) => {
      s.once('connect', resolve);
      s.once('connect_error', reject);
    });
    return s;
  }
  const snap = async (auth) => (await http('snapshot', auth)).json();
  try {
    const g = (
      await fixture.db.query(
        "insert into games(join_code,admin_token_hash,max_players) values('TEST',$1,8) returning id",
        [hashToken(host.token)]
      )
    ).rows[0];
    const otherHost = { kind: 'host', token: token() };
    await fixture.db.query(
      "insert into games(join_code,admin_token_hash,max_players) values('ELSE',$1,8)",
      [hashToken(otherHost.token)]
    );
    assert.equal((await http('open', host, {})).status, 200);
    await http('open', otherHost, {}, 'ELSE');
    assert.equal((await http('pair', a, { token: display.token })).status, 403);
    assert.equal((await http('snapshot', a)).status, 403);
    for (const [name, user, side] of [
      ['Aria', a, 'A'],
      ['Ben', b, 'B'],
      ['Fran', v, null],
    ])
      assert.equal((await http('join', user, { name, team: side })).status, 200);
    assert.equal((await http('snapshot', a, undefined, 'ELSE')).status, 403);
    await assert.rejects(socket(a, 'ELSE'));
    assert.equal((await http('uploads', v, {})).status, 403);
    assert.equal((await http('pair', host, { token: display.token })).status, 200);
    const hs = await socket(host),
      vs = await socket(v),
      as = await socket(a),
      ts = await socket(display);
    const song = randomUUID();
    await fixture.db.query(
      "insert into karaoke_media(id,game_id,title,bytes,duration_ms,status) values($1,$2,'Song',100,20000,'ready')",
      [song, g.id]
    );
    async function command(s, auth, type, extra = {}) {
      const { room } = await snap(auth);
      return s.emitWithAck('command', {
        type,
        key: randomUUID(),
        version: room.version,
        matchId: room.matchId,
        ...extra,
      });
    }
    assert.equal((await command(vs, v, 'choose', { mediaId: song })).status, 403);
    assert.equal((await command(hs, host, 'choose', { mediaId: song })).ok, true);
    assert.equal((await command(hs, host, 'start', { allowUnready: true })).ok, false);
    await ts.emitWithAck('device', { media: song, ready: true });
    const key = randomUUID(),
      room = (await snap(host)).room,
      start = {
        type: 'start',
        key,
        version: room.version,
        matchId: room.matchId,
        allowUnready: true,
      };
    const started = await hs.emitWithAck('command', start),
      twice = await hs.emitWithAck('command', start);
    assert.equal(started.ok, true);
    assert.equal(started.room.revision, twice.room.revision);
    assert.equal(
      (
        await as.emitWithAck('report', {
          mode: 'playing',
          pos: 20,
          epoch: started.room.anchor.epoch,
          matchId: room.matchId,
        })
      ).status,
      403
    );
    assert.equal(
      (
        await ts.emitWithAck('report', {
          mode: 'playing',
          pos: 3500,
          epoch: started.room.anchor.epoch,
          matchId: room.matchId,
        })
      ).ok,
      true
    );
    const rejoined = await socket(a);
    assert.equal((await rejoined.emitWithAck('sync', {})).room.anchor.pos, 3500);
    assert.equal((await command(as, a, 'finish')).status, 403);
    assert.equal((await command(ts, display, 'pause')).status, 403);
    assert.equal((await command(ts, display, 'finish')).ok, true);
    assert.equal((await command(as, a, 'vote', { team: 'A' })).status, 403);
    const results = await Promise.all([
      command(vs, v, 'vote', { team: 'B' }),
      command(vs, v, 'vote', { team: 'A' }),
    ]);
    assert.equal(results.filter((x) => x.ok).length, 1);
    assert.equal((await snap(v)).self.voted, true);
    const publicState = await snap(a);
    assert.equal(publicState.self.voted, false);
    assert.equal(publicState.room.ballots, undefined);
    assert.equal(publicState.room.result, null);
    const closed = await command(hs, host, 'close');
    assert.equal(closed.room.result.total, 1);
    const badId = randomUUID(),
      bytes = Buffer.from('a renamed document is not a video');
    const begin = await http('uploads', host, {
      id: badId,
      title: 'Broken song',
      filename: 'broken.mp4',
      mime: 'video/mp4',
      bytes: bytes.length,
    });
    assert.equal(begin.status, 200);
    const ticket = await begin.json();
    assert.equal(
      (
        await fetch(ticket.url, {
          method: 'PUT',
          headers: { 'Content-Type': 'video/mp4' },
          body: bytes,
        })
      ).status,
      200
    );
    assert.equal((await http('uploads/' + badId + '/complete', host, {})).status, 422);
    assert.ok(!(await (await http('library', host)).json()).items.some((m) => m.id === badId));
    const viewerId = (await snap(v)).actor.id;
    await fixture.db.query('update players set is_removed=true where id=$1', [viewerId]);
    const removed = once(vs, 'access.closed');
    await command(hs, host, 'next', { format: 'rematch' });
    await removed;
    assert.equal((await http('snapshot', v)).status, 403);
  } finally {
    for (const s of sockets) s.disconnect();
    await new Promise((r) => io.close(r));
    await fixture.close();
  }
});

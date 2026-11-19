// Loopback-only test double for the small PostgREST and Storage surface used by the real server.
// All karaoke writes execute migration 060's functions in PostgreSQL (PGlite).
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { testDatabase } from './database.mjs';

const allowed = {
  games: [
    'id',
    'join_code',
    'admin_token_hash',
    'max_players',
    'status',
    'phase',
    'current_game_id',
    'current_game_name',
    'config',
  ],
  players: ['id', 'game_id', 'session_id', 'is_removed'],
  karaoke_sessions: ['game_id', 'revision', 'state', 'tv_hash'],
  karaoke_media: ['id', 'game_id', 'title', 'bytes', 'duration_ms', 'status', 'created_at'],
  karaoke_receipts: ['game_id', 'actor', 'request_id'],
};
const calls = {
  karaoke_enroll: ['p_game', 'p_session', 'p_name', 'p_team'],
  karaoke_commit: ['p_game', 'p_revision', 'p_state', 'p_actor', 'p_key', 'p_vote'],
  karaoke_reserve_media: ['p_game', 'p_id', 'p_title', 'p_bytes'],
};
const jsonBody = async (req) => {
  const chunks = [];
  for await (const b of req) chunks.push(b);
  return Buffer.concat(chunks);
};
const arg = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
export async function createFixture() {
  const db = await testDatabase(),
    objects = new Map(),
    signatures = new Map(),
    uploads = new Map();
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Location,Upload-Offset,Tus-Resumable,Upload-Length,Content-Range'
    );
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      const url = new URL(req.url, 'http://localhost'),
        path = decodeURIComponent(url.pathname),
        query = url.searchParams;
      if (path.startsWith('/rest/v1/')) {
        const body =
          req.method === 'GET' ? {} : JSON.parse((await jsonBody(req)).toString() || '{}');
        const route = path.slice('/rest/v1/'.length);
        if (route.startsWith('rpc/')) {
          const func = route.slice(4),
            args = calls[func];
          if (!args) return send(404, {});
          const q = await db.query(
            `select ${func}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as value`,
            args.map((k) => arg(body[k]))
          );
          return send(200, q.rows[0].value);
        }
        const cols = allowed[route];
        if (!cols) return send(404, { code: 'PGRST205' });
        if (
          route === 'games' &&
          query.get('select') === 'status,players!players_game_id_fkey(id,is_removed)'
        ) {
          const id = query.get('id').slice(3);
          const g = (await db.query('select status from games where id=$1', [id])).rows[0];
          const members = (
            await db.query('select id,is_removed from players where game_id=$1', [id])
          ).rows;
          const rows = g ? [{ ...g, players: members }] : [];
          return send(
            200,
            String(req.headers.accept).includes('vnd.pgrst.object') ? rows[0] || null : rows
          );
        }
        const check = (col) => {
          if (!cols.includes(col)) throw Error('Unknown fixture column');
          return col;
        };
        const args = [],
          val = (v) => {
            args.push(arg(v));
            return '$' + args.length;
          };
        const filters = [...query.entries()].filter(
          ([k]) => !['select', 'order', 'on_conflict', 'limit'].includes(k)
        );
        const where = () =>
          filters.length
            ? ' where ' +
              filters.map(([k, v]) => `${check(k)}=${val(v.replace(/^eq\./, ''))}`).join(' and ')
            : '';
        let sql;
        if (req.method === 'GET') {
          const select = query.get('select') || '*';
          sql =
            `select ${select === '*' ? '*' : select.split(',').map(check).join(',')} from ${route}` +
            where();
          if (query.get('order') === 'created_at.desc') sql += ' order by created_at desc';
        } else if (req.method === 'POST') {
          const keys = Object.keys(body).map(check);
          sql = `insert into ${route}(${keys.join(',')}) values (${keys.map((k) => val(body[k])).join(',')})`;
          if (query.has('on_conflict'))
            sql += ` on conflict(${check(query.get('on_conflict'))}) do nothing`;
          sql += ' returning *';
        } else if (req.method === 'PATCH') {
          sql =
            `update ${route} set ` +
            Object.keys(body)
              .map((k) => check(k) + '=' + val(body[k]))
              .join(',') +
            where() +
            ' returning *';
        } else return send(405, {});
        const { rows } = await db.query(sql, args);
        return send(
          200,
          String(req.headers.accept).includes('vnd.pgrst.object') ? rows[0] || null : rows
        );
      }
      if (path === '/storage/v1/bucket/karaoke-media')
        return send(200, { name: 'karaoke-media', public: false, file_size_limit: 40000000 });
      const write = path.match(/^\/storage\/v1\/object\/upload\/sign\/(.+)$/),
        read = path.match(/^\/storage\/v1\/object\/sign\/(.+)$/);
      if (req.method === 'POST' && (write || read)) {
        const object = (write || read)[1],
          token = randomUUID();
        if (read && !objects.has(object)) return send(404, { error: 'Missing object' });
        signatures.set(token, { object, write: Boolean(write) });
        return send(
          200,
          write
            ? { url: '/object/upload/sign/' + object + '?token=' + token }
            : { signedURL: '/object/sign/' + object + '?token=' + token }
        );
      }
      if (write && req.method === 'PUT') {
        const sig = signatures.get(query.get('token'));
        if (!sig?.write || sig.object !== write[1]) return send(403, {});
        if (objects.has(write[1])) return send(409, {});
        objects.set(write[1], await jsonBody(req));
        return send(200, { Key: write[1] });
      }
      if (read && req.method === 'GET') {
        const sig = signatures.get(query.get('token')),
          bytes = objects.get(read[1]);
        if (!bytes || !sig || sig.write || sig.object !== read[1]) return send(403, {});
        const range = /^bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
        const first = range ? Number(range[1]) : 0,
          last = range?.[2] ? Math.min(bytes.length - 1, Number(range[2])) : bytes.length - 1;
        res.writeHead(range ? 206 : 200, {
          'Content-Type': 'video/mp4',
          'Accept-Ranges': 'bytes',
          'Content-Length': last - first + 1,
          ...(range ? { 'Content-Range': `bytes ${first}-${last}/${bytes.length}` } : {}),
        });
        res.end(bytes.subarray(first, last + 1));
        return;
      }
      if (path.startsWith('/storage/v1/upload/resumable/sign')) {
        let id = path.split('/').at(-1);
        const sig = signatures.get(req.headers['x-signature']);
        if (!sig?.write) return send(403, {});
        res.setHeader('Tus-Resumable', '1.0.0');
        if (req.method === 'POST') {
          const metadata = Object.fromEntries(
            (req.headers['upload-metadata'] || '').split(',').map((pair) => {
              const [k, v] = pair.split(' ');
              return [k, Buffer.from(v || '', 'base64').toString()];
            })
          );
          if (sig.object !== metadata.bucketName + '/' + metadata.objectName) return send(403, {});
          id = randomUUID();
          const location = '/storage/v1/upload/resumable/sign/' + id;
          uploads.set(id, {
            object: sig.object,
            bytes: Buffer.alloc(0),
            length: Number(req.headers['upload-length']),
          });
          res.setHeader('Location', location);
        }
        const u = uploads.get(id);
        if (!u || u.object !== sig.object) return send(404, {});
        if (req.method === 'HEAD') {
          res.writeHead(200, { 'Upload-Length': u.length, 'Upload-Offset': u.bytes.length });
          res.end();
          return;
        }
        if (req.method === 'PATCH' && Number(req.headers['upload-offset']) !== u.bytes.length)
          return send(409, {});
        u.bytes = Buffer.concat([u.bytes, await jsonBody(req)]);
        if (u.bytes.length === u.length) objects.set(sig.object, u.bytes);
        res.writeHead(req.method === 'POST' ? 201 : 204, { 'Upload-Offset': u.bytes.length });
        res.end();
        return;
      }
      if (req.method === 'DELETE' && path === '/storage/v1/object/karaoke-media') {
        const body = JSON.parse((await jsonBody(req)).toString());
        for (const k of body.prefixes ?? []) objects.delete('karaoke-media/' + k);
        return send(200, []);
      }
      return send(404, { error: 'Unknown local fixture route' });
    } catch (e) {
      return send(400, { code: e.code || 'TEST_ERROR', message: e.message });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    db,
    objects,
    uploads,
    close: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await db.close();
    },
  };
}

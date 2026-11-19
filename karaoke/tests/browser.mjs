import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createFixture } from './storage-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)),
  serverRoot = fileURLToPath(new URL('../../server/', import.meta.url));
const sample = join(root, 'fixtures/house-lights.mp4');
const fixture = await createFixture(),
  children = [],
  errors = [];
const temp = await mkdtemp(join(tmpdir(), 'mic-browser-'));
let browser,
  logs = '',
  host,
  tv;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function port() {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
function launch(args, cwd, env) {
  const c = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(c);
  for (const stream of [c.stdout, c.stderr])
    stream.on('data', (b) => {
      logs = (logs + b).slice(-5000);
    });
  return c;
}
async function online(url) {
  for (let n = 0; n < 100; n++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await sleep(100);
  }
  throw Error('Local test service failed to start: ' + logs);
}
async function capture(page, name) {
  if (!process.env.KARAOKE_CAPTURE_DIR) return;
  await mkdir(process.env.KARAOKE_CAPTURE_DIR, { recursive: true });
  await page.screenshot({ path: join(process.env.KARAOKE_CAPTURE_DIR, name + '.png') });
}
try {
  const apiPort = await port(),
    webPort = await port(),
    base = 'http://127.0.0.1:' + webPort;
  launch(['server.js'], serverRoot, {
    PORT: String(apiPort),
    SUPABASE_URL: fixture.url,
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-role',
    ALLOW_INSECURE_ADMIN: 'false',
    ROOM_CREATION_SECRET: '',
    EXTRA_ALLOWED_ORIGINS: base,
    KARAOKE_VOTE_SECONDS: '10',
    KARAOKE_TUS_ENDPOINT: fixture.url + '/storage/v1/upload/resumable/sign',
  });
  launch(
    [
      'node_modules/vite/bin/vite.js',
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(webPort),
      '--strictPort',
    ],
    root,
    { KARAOKE_DEV_API_PORT: String(apiPort) }
  );
  await Promise.all([online('http://127.0.0.1:' + apiPort + '/health'), online(base)]);
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--renderer-process-limit=4',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });
  async function page(mobile = false) {
    const context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 850 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    const p = await context.newPage();
    p.setDefaultTimeout(15000);
    p.on('pageerror', (e) => errors.push(e.message));
    return p;
  }
  host = await page();
  await host.goto(base);
  await capture(host, 'home');
  await host.getByRole('button', { name: 'Host a battle' }).click();
  await host.getByRole('heading', { name: 'Set the stage.' }).waitFor();
  const code = new URL(host.url()).pathname.split('/').at(-1);
  await host.getByRole('button', { name: 'Pair a TV' }).click();
  const display = await host.getByRole('link', { name: 'Open TV display' }).getAttribute('href');
  tv = await page();
  await tv.goto(display);
  await tv.getByRole('heading', { name: 'Join the battle.' }).waitFor();
  async function guest(name, role) {
    const p = await page(true);
    await p.goto(base + '/join/' + code);
    await p.getByLabel('Your name').fill(name);
    await p.getByRole('radio', { name: role }).check();
    await p.getByRole('button', { name: 'Join battle' }).click();
    await p.waitForURL((url) => /\/(play|watch)\//.test(url.pathname));
    return p;
  }
  const [a, b, a2, b2, voter, other] = await Promise.all([
    guest('Aria', 'Purple-side singer'),
    guest('Ben', 'Blue-side singer'),
    guest('Casey', 'Purple-side singer'),
    guest('Drew', 'Blue-side singer'),
    guest('Eli', 'Spectator'),
    guest('Fran', 'Spectator'),
  ]);
  await host.getByLabel('Choose video file').setInputFiles(sample);
  await host.getByRole('button', { name: 'Upload video', exact: true }).click();
  await host.getByRole('button', { name: 'Select', exact: true }).click();
  await tv.getByRole('button', { name: 'Enable TV sound' }).click();
  await host.getByRole('button', { name: 'Add handoff', exact: true }).click();
  await host.getByRole('button', { name: 'Add handoff', exact: true }).click();
  assert.equal(await host.locator('.cuts input').count(), 5);
  await host.getByRole('button', { name: 'Save handoffs' }).click();
  await host.locator('.track[aria-label="Turn timeline, 6 segments"]').waitFor();
  await host.reload();
  await host.getByLabel('Switch 5 seconds').waitFor();
  assert.equal(await host.locator('.cuts input').count(), 5);
  await host.getByRole('button', { name: 'Remove switch 5', exact: true }).click();
  await host.getByRole('button', { name: 'Remove switch 4', exact: true }).click();
  const cuts = [3, 9, 15];
  for (let i = 0; i < cuts.length; i++)
    await host.getByLabel('Switch ' + (i + 1) + ' seconds').fill(String(cuts[i]));
  await host.getByRole('button', { name: 'Save handoffs' }).click();
  await host.getByText('4 of 4 singers ready').waitFor();
  await capture(host, 'host');
  await host.getByRole('button', { name: 'Start match', exact: true }).click();
  await Promise.all([
    a.getByRole('heading', { name: 'YOUR TURN' }).waitFor(),
    b.getByRole('heading', { name: 'UP NEXT' }).waitFor(),
  ]);
  const media = (p) =>
    p.locator('video').evaluate((v) => ({ pos: v.currentTime, muted: v.muted, paused: v.paused }));
  await tv.waitForFunction(() => document.querySelector('video')?.currentTime > 0.4);
  const samples = [];
  for (let i = 0; i < 16; i++) {
    const [lead, ...followers] = await Promise.all([tv, a, b].map(media));
    assert.equal(lead.muted, false);
    for (const f of followers) {
      assert.equal(f.muted, true);
      samples.push(Math.abs(f.pos - lead.pos) * 1000);
    }
    await sleep(100);
  }
  console.log(
    'Two muted followers vs audible TV, ' +
      samples.length +
      ' samples: median ' +
      Math.round(samples.toSorted((x, y) => x - y)[samples.length >> 1]) +
      ' ms, maximum ' +
      Math.round(Math.max(...samples)) +
      ' ms.'
  );
  await b.getByRole('heading', { name: 'YOUR TURN' }).waitFor();
  await capture(b, 'singer');
  await capture(tv, 'tv');
  await host.getByRole('button', { name: 'Pause', exact: true }).click();
  await tv.waitForFunction(() => document.querySelector('video')?.paused);
  await a.waitForFunction(() => document.querySelector('video')?.paused);
  const paused = (await media(tv)).pos;
  await sleep(350);
  assert.ok(Math.abs((await media(tv)).pos - paused) < 0.05);
  await host.getByLabel('Seek to (seconds)').fill('11');
  await host.getByRole('button', { name: 'Seek', exact: true }).click();
  await tv.waitForFunction(() => Math.abs(document.querySelector('video')?.currentTime - 11) < 0.2);
  await host.getByRole('button', { name: 'Resume', exact: true }).click();
  await a.reload();
  await a.waitForFunction(() => {
    const v = document.querySelector('video');
    return v?.currentTime > 10 && !v.paused;
  });
  await a.getByRole('heading', { name: 'YOUR TURN' }).waitFor();
  await host.getByRole('button', { name: 'Switch now' }).click();
  await b.getByRole('heading', { name: 'YOUR TURN' }).waitFor();
  await host.getByRole('button', { name: 'Restart song' }).click();
  await tv.waitForFunction(() => document.querySelector('video')?.currentTime < 2);
  assert.equal(await a.getByRole('button', { name: 'End song & vote' }).count(), 0);
  await tv.getByRole('button', { name: 'End song & vote' }).click();
  await voter.getByRole('button', { name: 'Team Purple', exact: true }).click();
  await voter.getByText('Your vote is in.').waitFor();
  await voter.reload();
  await voter.getByText('Your vote is in.').waitFor();
  assert.equal(await a.getByRole('button', { name: 'Team Purple', exact: true }).count(), 0);
  await other.getByRole('button', { name: 'Team Purple', exact: true }).click();
  await host.getByRole('button', { name: 'Close voting & reveal' }).click();
  await tv.getByRole('heading', { name: 'Team Purple wins!' }).waitFor();
  await capture(tv, 'result');
  assert.equal(
    (await fixture.db.query('select count(*)::int n from karaoke_ballots')).rows[0].n,
    2
  );
  await host.getByRole('button', { name: 'Run it back' }).click();
  const enable = tv.getByRole('button', { name: 'Enable TV sound' });
  if (await enable.isVisible()) await enable.click();
  await host.getByText('4 of 4 singers ready').waitFor();
  await host.getByRole('button', { name: 'Start match', exact: true }).click();
  await host.getByLabel('Seek to (seconds)').fill('18.7');
  await host.getByRole('button', { name: 'Seek', exact: true }).click();
  await voter.getByRole('button', { name: 'Team Purple', exact: true }).waitFor();
  await voter.getByRole('button', { name: 'Team Purple', exact: true }).click();
  await other.getByRole('button', { name: 'Team Blue', exact: true }).click();
  await tv.getByRole('heading', { name: 'It’s a tie.' }).waitFor({ timeout: 18000 });
  await host.getByRole('button', { name: 'New challenger' }).click();
  await b.getByRole('heading', { name: 'In the crowd.' }).waitFor();
  assert.equal(await host.getByLabel('Role for Aria').inputValue(), 'A');
  assert.equal(await host.getByLabel('Role for Ben').inputValue(), '');
  // Append a legal MP4 free box to force a multi-chunk TUS transfer without changing the media.
  const file = join(temp, 'large-song.mp4'),
    free = Buffer.alloc(7 * 1024 * 1024);
  free.writeUInt32BE(free.length);
  free.write('free', 4);
  await writeFile(file, Buffer.concat([await readFile(sample), free]));
  let held, release;
  const firstPatch = new Promise((r) => (held = r)),
    gate = new Promise((r) => (release = r));
  await host.route('**/upload/resumable/sign/**', async (route) => {
    if (route.request().method() === 'PATCH' && held) {
      held();
      held = null;
      await gate;
      await route.abort().catch(() => {});
    } else await route.continue();
  });
  await host.getByLabel('Choose video file').setInputFiles(file);
  await host.getByRole('button', { name: 'Upload video', exact: true }).click();
  await Promise.race([
    firstPatch,
    sleep(12000).then(() => {
      throw Error('No second TUS chunk');
    }),
  ]);
  await host.getByRole('button', { name: 'Cancel upload' }).click();
  release();
  await host.getByRole('button', { name: 'Retry upload' }).click();
  await host.getByText('large-song', { exact: true }).waitFor();
  assert.equal(fixture.uploads.size, 1);
  assert.ok([...fixture.uploads.values()].every((u) => u.bytes.length === u.length));
  assert.deepEqual(errors, []);
  console.log(
    'Passed actual room creation, upload/verification, 2v2, handoff, host controls, refresh, private voting, natural end, timed tie, challenger setup and multi-chunk signed TUS.'
  );
} catch (e) {
  if (host)
    console.error(
      'Host screen:',
      (
        await host
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-1800)
    );
  if (tv)
    console.error(
      'TV screen:',
      (
        await tv
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-500)
    );
  console.error(
    'Browser errors:',
    errors,
    'Server log:',
    logs.replace(/[A-Za-z0-9_-]{40,}/g, '[redacted]').slice(-2200)
  );
  throw e;
} finally {
  await browser?.close();
  for (const c of children) c.kill();
  await fixture.close();
  await rm(temp, { recursive: true, force: true });
}

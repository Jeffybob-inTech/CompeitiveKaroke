import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  newSession,
  transition,
  publicRoom,
  privateVote,
  position,
  makeSegments,
} from '../../server/karaoke/rules.js';
import {
  inspectTracks,
  uploadRequest,
  signedTusEndpoint,
  probeFile,
} from '../../server/karaoke/media.js';
import { fileURLToPath } from 'node:url';
const host = { kind: 'host', id: 'host' },
  tv = { kind: 'tv', id: 'tv' },
  viewer = { kind: 'guest', id: 'viewer' };
const song = { id: randomUUID(), duration: 20000, title: 'House lights', status: 'ready' };
const apply = (s, type, p = {}, actor = host, f = {}) =>
  transition(
    s,
    actor,
    { matchId: s.matchId, version: s.version, type, ...p },
    { song, tvReady: true, singersReady: true, now: 10000, voteMs: 15000, ...f }
  );
function setup() {
  const s = newSession();
  s.members = [
    { id: 'first', team: 'A' },
    { id: 'second', team: 'B' },
    { id: 'viewer', team: null },
    { id: 'other', team: null },
  ];
  return apply(s, 'choose', { mediaId: song.id });
}
test('four segments cover every millisecond, including an uneven duration; reject gaps and invalid edits', () => {
  const s = setup();
  assert.deepEqual(
    s.segments.map((v) => [v.start, v.end, v.team]),
    [
      [0, 5000, 'A'],
      [5000, 10000, 'B'],
      [10000, 15000, 'A'],
      [15000, 20000, 'B'],
    ]
  );
  assert.equal(makeSegments(9, [2, 4, 6]).at(-1).end, 9);
  for (const cuts of [[1, 1], [0], [20000], [30000], ['100'], []])
    assert.throws(() => makeSegments(20000, cuts));
});
test('start enforces two sides, verified media, playable TV and explicit singer readiness override', () => {
  const s = setup();
  assert.throws(() => apply(newSession(), 'start'));
  assert.throws(() => apply(s, 'start', {}, host, { tvReady: false }));
  assert.throws(() => apply(s, 'start', {}, host, { singersReady: false }));
  assert.equal(
    apply(s, 'start', { allowUnready: true }, host, { singersReady: false }).anchor.mode,
    'arming'
  );
  s.members = s.members.filter((p) => p.team !== 'B');
  assert.throws(() => apply(s, 'start'));
});
test('TV acknowledges actual playback, freezes on stall; seeks fence old reports and pause/resume', () => {
  let s = apply(setup(), 'start');
  const epoch = s.anchor.epoch;
  s = apply(s, 'report', { epoch, mode: 'playing', pos: 3000 }, tv);
  assert.equal(position(s, 11000), 4000);
  s = apply(s, 'report', { epoch, mode: 'stalled', pos: 3100 }, tv);
  assert.equal(position(s, 50000), 3100);
  s = apply(s, 'pause');
  s = apply(s, 'seek', { pos: 12400 });
  assert.equal(s.anchor.mode, 'paused');
  assert.throws(() => apply(s, 'report', { epoch, mode: 'playing', pos: 1 }, tv));
  s = apply(s, 'resume');
  assert.equal(s.anchor.pos, 12400);
});
test('switch now preserves coverage and changes side at the boundary without seeking', () => {
  let s = apply(setup(), 'start');
  s = apply(s, 'seek', { pos: 3200 });
  const a = s.anchor;
  s = apply(s, 'switch');
  assert.deepEqual(s.anchor, a);
  assert.deepEqual(
    s.segments.slice(0, 2).map((v) => [v.start, v.end, v.team]),
    [
      [0, 3200, 'A'],
      [3200, 5000, 'B'],
    ]
  );
  assert.ok(
    s.segments
      .slice(1)
      .every((v, i) => v.start === s.segments[i].end && v.team !== s.segments[i].team)
  );
  s = apply(s, 'switch');
  assert.ok(
    s.segments
      .slice(1)
      .every((v, i) => v.start === s.segments[i].end && v.team !== s.segments[i].team)
  );
});
test('role, match ID, control version and natural end checks fence stale or ineligible clients', () => {
  const s = apply(setup(), 'start');
  assert.throws(() => apply(s, 'finish', {}, viewer));
  assert.equal(apply(s, 'finish', {}, tv).phase, 'voting');
  assert.throws(() => apply(s, 'pause', {}, tv));
  assert.throws(() => apply(s, 'finish', { matchId: randomUUID() }));
  assert.throws(() => apply(s, 'pause', { version: -1 }));
  assert.throws(() => apply(s, 'report', { epoch: s.anchor.epoch, pos: 200, mode: 'ended' }, tv));
  const done = apply(s, 'report', { epoch: s.anchor.epoch, pos: 20000, mode: 'ended' }, tv);
  assert.equal(done.finishReason, 'ended');
  assert.equal(done.phase, 'voting');
});
test('ballots are private, unique, deadline-bound, bound to the match, and frozen to spectators', () => {
  let s = apply(setup(), 'start');
  assert.throws(() => apply(s, 'vote', { team: 'A' }, viewer));
  s = apply(s, 'finish');
  assert.equal(s.result, null);
  for (const id of ['first', 'second', 'late'])
    assert.throws(() => apply(s, 'vote', { team: 'B' }, { kind: 'guest', id }));
  assert.throws(() => apply(s, 'vote', { team: 'A' }, viewer, { now: s.ballotEnds }));
  s = apply(s, 'vote', { team: 'A' }, viewer);
  assert.throws(() => apply(s, 'vote', { team: 'B' }, viewer));
  assert.equal(privateVote({ state: s }, viewer).voted, true);
  const snapshot = publicRoom({ state: s, revision: 12 });
  assert.equal(snapshot.ballots, undefined);
  assert.equal(snapshot.eligible, undefined);
  assert.equal(snapshot.result, null);
  s = apply(s, 'close');
  assert.equal(s.result.percentages.A, 100);
  assert.equal(s.crown.streak, 1);
});
test('draws and empty ballots leave the incumbent; rematches increment the same lineup, new lineups start at one', () => {
  let s = apply(apply(setup(), 'start'), 'finish');
  const blank = apply(s, 'close');
  assert.equal(blank.result.total, 0);
  assert.deepEqual(blank.result.percentages, { A: 0, B: 0 });
  const first = apply(apply(s, 'vote', { team: 'A' }, viewer), 'close');
  let next = apply(first, 'next', { format: 'rematch' });
  assert.notEqual(next.matchId, first.matchId);
  s = apply(apply(next, 'start'), 'finish');
  let draw = apply(s, 'vote', { team: 'A' }, viewer);
  draw = apply(draw, 'vote', { team: 'B' }, { kind: 'guest', id: 'other' });
  draw = apply(draw, 'close');
  assert.equal(draw.result.winner, null);
  assert.deepEqual(draw.crown, first.crown);
  const defended = apply(apply(s, 'vote', { team: 'A' }, viewer), 'close');
  assert.equal(defended.crown.streak, 2);
  next = apply(defended, 'next', { format: 'challenger' });
  assert.equal(next.members.find((m) => m.id === 'first').team, 'A');
  assert.equal(next.members.find((m) => m.id === 'second').team, null);
  next = apply(next, 'assign', { player: 'second', team: 'B' });
  next = apply(next, 'assign', { player: 'other', team: 'A' });
  const win = apply(
    apply(apply(apply(next, 'start'), 'finish'), 'vote', { team: 'A' }, viewer),
    'close'
  );
  assert.equal(win.crown.streak, 1);
});
test('MP4 file rules inspect codecs and byte limits, and compute the signed endpoint', async () => {
  const body = { id: randomUUID(), filename: 'song.MP4', mime: 'video/mp4', bytes: 100 };
  assert.throws(() => uploadRequest(body, 90));
  assert.throws(() => uploadRequest({ ...body, filename: 'x.mov' }, 100));
  assert.equal(uploadRequest(body, 100).title, 'song');
  assert.throws(() => inspectTracks({ streams: [] }));
  assert.equal(
    signedTusEndpoint('https://example.supabase.co'),
    'https://example.storage.supabase.co/storage/v1/upload/resumable/sign'
  );
  const duration = await probeFile(
    fileURLToPath(new URL('../fixtures/house-lights.mp4', import.meta.url))
  );
  assert.ok(duration >= 15000);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './database.mjs';
import { newSession } from '../../server/karaoke/rules.js';
test('migration is repeatable; enrollment, CAS, duplicate receipts, ballot uniqueness, archiving and RLS', async () => {
  const db = await testDatabase();
  try {
    const {
      rows: [g],
    } = await db.query(
      "insert into games(join_code,admin_token_hash,max_players) values('TEST','hash',4) returning id"
    );
    const s = newSession();
    await db.query('insert into karaoke_sessions(game_id,state) values($1,$2)', [
      g.id,
      JSON.stringify(s),
    ]);
    const enroll = async (name, key) =>
      (await db.query('select karaoke_enroll($1,$2,$3,null) as id', [g.id, key, name])).rows[0].id;
    const voter = await enroll('Spectator', 'guest-a');
    assert.equal(voter, await enroll('Spectator', 'guest-a'));
    await assert.rejects(enroll('Spectator', 'guest-b'));
    const state = { ...s, phase: 'voting', eligible: [voter], ballots: {} };
    const commit = async (rev, next, key, vote = null) =>
      (
        await db.query('select karaoke_commit($1,$2,$3,$4,$5,$6) as result', [
          g.id,
          rev,
          JSON.stringify(next),
          voter,
          key,
          vote,
        ])
      ).rows[0].result;
    assert.equal(await commit(0, state, randomUUID()), 'conflict');
    assert.equal(await commit(1, state, randomUUID()), 'applied');
    const key = randomUUID(),
      voted = { ...state, ballots: { [voter]: 'A' } };
    assert.equal(await commit(2, voted, key, 'A'), 'applied');
    assert.equal(await commit(2, voted, key, 'A'), 'duplicate');
    await assert.rejects(commit(3, voted, randomUUID(), 'B'));
    assert.equal(
      await commit(3, { ...voted, phase: 'results', result: { winner: 'A' } }, randomUUID()),
      'applied'
    );
    assert.equal((await db.query('select count(*)::int n from karaoke_ballots')).rows[0].n, 1);
    assert.equal(
      (await db.query('select summary from karaoke_results')).rows[0].summary.result.winner,
      'A'
    );
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from karaoke_sessions'));
    await assert.rejects(db.query('select karaoke_enroll($1,$2,$3,null)', [g.id, 'key', 'person']));
    await db.exec('reset role');
    assert.equal(
      (await db.query("select public from storage.buckets where id='karaoke-media'")).rows[0]
        .public,
      false
    );
  } finally {
    await db.close();
  }
});

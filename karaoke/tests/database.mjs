import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
const migrations = new URL('../../server/migrations/', import.meta.url);
export async function testDatabase() {
  const db = new PGlite();
  const initial = await readFile(new URL('001_Initial.sql', migrations), 'utf8');
  await db.exec(
    initial.slice(
      initial.indexOf('create or replace function'),
      initial.indexOf('create table if not exists public.rounds')
    )
  );
  await db.exec(
    'create role anon; create role authenticated; create role service_role bypassrls; create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);'
  );
  await db.exec(await readFile(new URL('053_sixteen_player_rooms.sql', migrations), 'utf8'));
  const migration = await readFile(new URL('060_competitive_karaoke.sql', migrations), 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  return db;
}

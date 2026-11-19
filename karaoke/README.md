# King of the Mic

Two teams sing along to an uploaded karaoke video. The TV plays the soundtrack, singer phones follow the same video muted, and spectators decide the winner.

## Start the project

1. Apply `server/migrations/060_competitive_karaoke.sql` in the Supabase project used by the supplied server. Apply it after the project's existing Unfiltered migrations. The migration creates five karaoke tables, three service-only functions and the private `karaoke-media` bucket.
2. Configure the existing `server/` with its private `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Install FFprobe on the server or point `FFPROBE_PATH` at the executable. Add the karaoke web origin to `EXTRA_ALLOWED_ORIGINS`, preserving the other entries. See `server/karaoke/.env.example`.
3. From `server/`, run `npm ci` and `npm start`. Keep the original repository layout. The supplied server imports shared source modules from `client/`.
4. From `karaoke/`, use Node 22.12 or later and run `npm ci` followed by `npm run dev`. Open the Vite address. With `VITE_API_ORIGIN` blank, Vite forwards `/api` and `/socket.io` to port 3000. For a LAN test, open Vite using the computer's LAN IP and allow that exact web origin on the server. Phones can scan the QR from that address.
5. Choose **Host a battle**. If the server uses `ROOM_CREATION_SECRET`, enter the creation password when prompted. To open karaoke for an existing room, visit `/host/CODE` and enter its room admin token.

## Play the first round

1. In **Room & display**, choose **Pair a TV**. Open the private display link on the browser connected to the TV. Give guests the separate public join QR or room code.
2. Have four guests join as singers, two per side, and at least one guest join as a spectator. The host can rename teams and reassign guests during setup.
3. Under **Song library**, choose `fixtures/house-lights.mp4` for a 20-second soundcheck. It includes an original backing track and four timed lines baked into the picture. Preview the video, confirm the duration, enter a title, click **Upload video**, then **Select**.
4. Press **Enable TV sound** on the TV. Check singer readiness in the host console and edit the three handoff times if needed. **Start anyway** lets an individual phone catch up after the TV is ready.
5. Use **Pause**, **Resume**, **Restart song**, **Seek**, or **Switch now** during the performance. **Finish early** freezes playback and opens voting. Reaching the end of the video also opens voting.
6. A spectator enrolled before the ballot opens can cast one vote. The host can reveal the result immediately or let the timer expire. **Run it back** keeps both sides. **New challenger** keeps the champion and frees the other side for reassignment. Ties and empty ballots preserve the incumbent. A changed winning lineup starts a new streak.

## Deploy

Deploy the updated server from the original repository, using its existing start command. Set `EXTRA_ALLOWED_ORIGINS` to include the production karaoke frontend. Confirm FFprobe is installed in the deployed server image.

Deploy `karaoke/` as a separate static app. Set `VITE_API_ORIGIN` to the HTTPS origin of the existing API before building. Use `npm ci && npm run build` and publish `dist/`. When using Vercel, select `karaoke/` as the project root. It contains the route rewrites. On other hosts, route `/join/*`, `/host/*`, `/tv/*`, `/play/*` and `/watch/*` to `index.html`. A same-origin reverse proxy must forward both `/api/*` and the `/socket.io/*` WebSocket upgrade.

| Configuration | Location | Purpose |
| --- | --- | --- |
| `VITE_API_ORIGIN` | Browser build | API origin. Blank uses the current origin. |
| `VITE_KARAOKE_DRIFT_MS` | Browser build | Phone correction threshold, default 400 ms. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Existing server only | Database access, private media and path-scoped signing. |
| `EXTRA_ALLOWED_ORIGINS` | Server | Comma-separated list including the karaoke web origin. |
| `ROOM_CREATION_SECRET` | Server, optional | Existing gate for room creation. |
| `KARAOKE_MAX_BYTES`, `KARAOKE_PROJECT_MAX_BYTES` | Server | App cap and mirror of the actual project-wide storage limit. Both default to 40,000,000 bytes. |
| `KARAOKE_VOTE_SECONDS` | Server | Default 15 seconds. Configurable from 5 to 120. |
| `FFPROBE_PATH` | Server, optional | Installed FFprobe binary. |
| `KARAOKE_TUS_ENDPOINT` | Server, optional | Full signed resumable endpoint for a custom or self-hosted Storage domain. |
| `KARAOKE_DEV_API_PORT` | Local Vite process | Overrides local API port 3000. |

## Uploads and retention

The supported input is a 1-second to 1-hour MP4 with one 8-bit H.264 4:2:0 video track and one AAC-LC audio track. Browser preview checks local playback. The server verifies the downloaded object's byte count, container, streams and duration before listing it as ready. An incompatible video needs to be exported again.

Small files use a signed PUT directly to Storage. Files above 6 MiB use signed resumable TUS with 6 MiB chunks. The host can cancel and retry. To resume a large upload in the same browser profile after refreshing, select the same file and title. The room library supports up to 40 ready or pending songs. Each object has a unique room-scoped path. Playback links expire after 15 minutes and clients request fresh links.

The UI displays the minimum of the current bucket limit, the app cap and the configured project cap. Set `KARAOKE_PROJECT_MAX_BYTES` to the actual global limit in your project's Storage settings. For a larger cap, update all three values. Supabase enforces its own limits. [Upload limits](https://supabase.com/docs/guides/storage/uploads/file-limits) · [Resumable uploads](https://supabase.com/docs/guides/storage/uploads/resumable-uploads)

Ready songs persist across matches. From `server/`, run `node karaoke/cleanup.js` to preview orphaned objects and expired uploads. `node karaoke/cleanup.js --apply` removes eligible objects and expires unfinished reservations older than 48 hours. Deleting a parent game cascades to its karaoke records. The cleanup script removes the remaining private objects after the grace period.

## Playback and identities

The paired TV acknowledges its actual position. Phones estimate the server clock from round trips, follow the last TV anchor and correct large drift. Host seeks and pauses increment a playback generation that fences out old acknowledgments. A scheduled handoff changes the turn indicator while the same video element keeps playing. A stalled phone can resync independently. The TV's buffering status pauses followers.

The join code admits guests under the parent room's join and capacity settings. The supplied schema caps new rooms at 16 guests. Host and TV credentials are separate from guest seats. Only enrolled spectator identities can vote. Anonymous identity lives in a browser profile, so the app cannot establish whether two profiles belong to one person.

Use a single Node/Socket.IO server instance for this MVP. Persistent state lives in PostgreSQL. The server process coordinates live display ownership, device readiness and broadcasts. After a server restart, a fresh snapshot restores the round and an overdue ballot closes on the next room access.

## Tests and handoff

From `karaoke/`, run `npm test` after installing dependencies in both `karaoke/` and `server/`. Run `npm run build` before `npm run test:browser`. The browser test needs Chromium with H.264/AAC support. Set `CHROMIUM_PATH` to an installed executable or use `npx playwright-core install chromium`. Build with `VITE_API_ORIGIN` blank for this test. It starts the supplied server, a local frontend, and disposable PostgreSQL/Storage fixtures using test-only credentials.

[Integration map and event contracts](INTEGRATION.md) · [Verification and device checklist](TESTING.md)

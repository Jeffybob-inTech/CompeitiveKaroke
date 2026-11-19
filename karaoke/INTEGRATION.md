# Integration map

| Existing source | What karaoke uses |
| --- | --- |
| `server/routes/games.js`, `services/roomService.js`, migration `001` | The existing `POST /api/games` creates a parent `games` row and returns the only room admin credential. The optional room-creation secret stays in the existing gate. An existing host can also activate karaoke on a known room. |
| `db/repository.js`, `utils/tokens.js`, `utils/validation.js` | Same room lookup, name normalization, timing-safe host token verification, and `players` table. Karaoke guests have a separate random browser credential. Only its digest enters `players.session_id`. Public player IDs cannot resume a guest. |
| `server/server.js`, `config.js` | Same Express process, origin allowlist and Socket.IO server. `/karaoke` is a separately authenticated namespace. The legacy socket handlers and state payloads serve a different game. |
| `db/supabase.js`, migration `046`, `048` | Same server-only Supabase client. Court submissions have a 20-second duration constraint. Full songs go in a dedicated private `karaoke-media` bucket. |
| `services/videoPipelineCore.js` | The bounded video work queue and media process runner are reused for local, protocol-restricted FFprobe inspection. |
| Original `client/` | The new build lives in `karaoke/`. The existing server still imports some of its original shared modules from `client/`, so deploy the server from the supplied repository layout. |

## Additions

Migration `060_competitive_karaoke.sql` adds a session aggregate keyed by the original game, room media, private ballots, idempotency receipts and immutable completed-round records. PostgreSQL serializes enrollment and commits. A single revision covers the complete state transition. Control edits carry a separate version so ordinary TV heartbeats do not invalidate them.

`server/karaoke/` contains the room rules, Supabase adapter, upload validation, and HTTP/Socket.IO handlers. `server/server.js` mounts the router and namespace. TV pairing issues a dedicated display credential. Singer and spectator credentials cannot issue host commands. Only the active paired display acknowledges playback. Room subscribers get a filtered snapshot, and each voter's confirmation is private.

`karaoke/` is an independent Vite application. Its browser configuration only names the existing API origin and optional follower drift tolerance.

## HTTP and room events

The HTTP base is `/api/karaoke/:code`. Protected requests carry `Authorization: Bearer …` and `X-Karaoke-Role` set to `host`, `guest` or `tv`. The server verifies the credential against the requested room. Never put a host token in a QR. The public join QR contains a code only. The private TV link places its dedicated display credential in a fragment and the client clears the fragment on arrival.

| Request | Authorized caller | Result |
| --- | --- | --- |
| `POST open` | Parent room host | Activate or resume karaoke in the existing game |
| `POST join` | New or returning guest | Validate name, requested role, room lock and capacity. Enroll or reconnect using the same private browser credential |
| `POST pair` | Host | Install a new dedicated TV credential and retire the previous display |
| `GET snapshot` | Room member, host or TV | Versioned state and the caller's own voting eligibility and receipt |
| `GET library`, `POST uploads`, `POST uploads/:id/complete` | Host | Room-scoped library and size limit, signed upload reservation, verified media publication |
| `GET media/:id/url` | Authorized room client | Expiring playback link. Guests and TV can request the selected song only |

Connect to the Socket.IO namespace `/karaoke` with `{code, kind, token}` in the handshake. Subscribe to `room` for a complete filtered snapshot on each public change. Keep the highest `room.revision`. First load the HTTP snapshot, then attach listeners and call `sync` on every connection to close the subscription gap. The client periodically refreshes the snapshot while connected. The `clock` acknowledgment provides server time for round-trip offset estimation. `presence` tracks readiness by media ID and guest. `device` publishes the local device's readiness.

`command` accepts `{type, matchId, version, key, ...fields}`. `key` is a UUID generated once per logical operation and reused on retry. The host's control `version` is independent of telemetry. All host operations, votes, and TV reports run through server authorization and a database revision check. `report` requires the active paired TV and the current playback `epoch`.

| Intent | Command or event |
| --- | --- |
| Name or assign teams, change roles | `names {A,B}`, `assign {player,team}`. A null team is a spectator |
| Choose a verified song, edit switches | `choose {mediaId}`, `timeline {cuts}`. Cuts are strictly increasing milliseconds inside the song |
| Control playback | `start`, `pause`, `resume`, `seek {pos}`, `switch`, `finish`. Restart uses `seek {pos:0}` |
| Vote, reveal and continue | Guest `vote {team}`. Host `close` and `next {format:"rematch" or "challenger"}` |
| Acknowledge actual playback | TV `report {matchId,epoch,pos,mode}` with `playing`, `stalled` or `ended` |
| Subscribe to room changes | `session.snapshot`, `participant.updated`, `media.ready`, `match.configured`, `match.started`, `playback.updated`, `turn.changed`, `match.finished`, `voting.opened`, `voting.closed`, `results.revealed` |
| Private replies | `vote.accepted` only to the submitting socket, `session.error` only to the requester, and a per-identity receipt in each snapshot |

Public notifications reference the same match ID and revision as the accompanying `room` snapshot. A TV reports at handoffs as well as during its heartbeat. Clients can render an upcoming boundary between reports from the stored segments and TV anchor. The private ballot map and individual choices are excluded from all public snapshots. Closing voting archives an immutable round result in the same PostgreSQL transaction as updating the crown. The server treats the host and the TV as control/display roles. A host who joins as a separate spectator guest follows the same eligibility rule as everyone else.

## Points to confirm on the existing deployment

The source archive contains migrations but no live database credentials or bucket settings. Confirm migration 060, bucket and global size limits, FFprobe availability, and the new web origin on your running server. Existing guest capacity and lock settings continue to apply. For more than one server instance, display ownership and broadcasts will need coordination across instances.

Future crowd reactions, challenges and timed lyrics can be added as separate commands, events or segment metadata after playtesting. `singerId` is reserved on segments for individual handoffs. The current winner is determined entirely by verified spectator ballots.

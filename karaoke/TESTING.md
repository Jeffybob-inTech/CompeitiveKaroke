# Verification and playtest

## Automated checks

| Check | Result |
| --- | --- |
| `npm run build` in `karaoke/` | TypeScript and Vite production build passed. |
| `npm test` in `karaoke/` | 10 tests passed covering phase transitions, segment validation, host/TV authorization, idempotency, room isolation, invalid media, vote uniqueness, ties, zero votes and streaks. |
| Database migration | Applied twice in PGlite against the supplied game/player schema. Tests exercised the service-only functions, RLS grants, database uniqueness, optimistic concurrency and archived results. |
| `npm run test:browser` | Eight independent Chromium browser profiles played two rounds using the supplied Node server, a PostgreSQL test database and a local Storage protocol fixture. Four singers, two spectators, host and TV joined through the UI. |
| Video and controls | Loaded and verified an MP4, edited three handoffs, started a 2v2, observed the first scheduled handoff, paused, resumed, sought, switched immediately, restarted the video and finished early. A singer refreshed during playback and resumed near the current TV position. |
| Voting and continuation | Refreshed a spectator after voting and recovered its private receipt. The first match awarded the crown. The next match ended naturally, split the vote equally and closed on the timer. The challenger flow kept the champion lineup and reopened the other side. |
| Upload recovery | Browser test interrupted the second TUS chunk, cancelled the upload, resumed the same upload ID, verified the object and listed the finished song. An automated server test rejected a renamed non-video file and excluded it from the library. |
| Existing server tests | On the original archive and the integrated version, 183 of 191 passed. The same eight failed in both runs, covering Night Album/Video Court export behavior, queue prompts and Silent Director trailer expectations. |

In the release browser run, 32 near-simultaneous comparisons of two muted singer video elements with the unmuted TV element measured 87 ms median absolute offset and 131 ms maximum. The local runner used one computer, a loopback network and the included 20-second video. The test read actual media-element playback times. It did not measure sound arriving at speakers, Bluetooth latency or synchronization on physical phones.

## Physical TV and phone checklist

Use the deployed API and Supabase project for this pass. The automated Storage fixture exercises the signed upload and playback paths locally. The hosted gateway, account limits, mobile decoders and party Wi-Fi still need this test.

| Step | What to check |
| --- | --- |
| 1. Open the room | Create a room from the karaoke client. Connect an HDMI TV or a browser on the display using the private TV link. Scan the public QR on an iPhone and an Android phone. Add other guests or separate profiles to make a 2v2 and at least one spectator. |
| 2. Upload the soundcheck | Preview and upload `fixtures/house-lights.mp4`. Confirm the title, 20-second duration and selectable ready status. Upload a second file above 6 MiB, interrupt the connection, then retry. Check that a rejected file gives an actionable error. |
| 3. Verify readiness | Select the song, enable sound on the TV, and confirm the host sees it as ready. Leave one singer loading to exercise the readiness warning. A disconnected or unready TV must block Start. |
| 4. Follow the turns | Start with the four equal segments. Listen for sound only on the TV. The first two singers see YOUR TURN, and the opposing pair see UP NEXT. Watch at 5, 10 and 15 seconds for coherent handoffs and continuous video. |
| 5. Stress playback | Pause, seek, resume, switch now and restart from the host. Background one singer phone, rotate it and reopen it. Pause network access to the TV and confirm followers hold. Restore the TV and verify that the song continues from the room position. A single buffering phone should leave the TV running. |
| 6. Measure drift | Film the TV and both phones together with a separate device, using the visible cue changes in the soundcheck. Record offsets at several handoffs and after a seek. Repeat on party Wi-Fi. Record browser, phone model and whether the TV uses Bluetooth audio. |
| 7. Finish and vote | Finish early. Confirm playback stops, then vote on a spectator phone, refresh, and confirm the receipt persists. Try a singer phone and a guest arriving after voting opens. Both should see the waiting view. Close the ballot and check exact percentages against the votes cast. |
| 8. Keep the room | Run a rematch with no votes, a tied round and a decisive round. Confirm the crown survives a tie and a no-vote round. Select New challenger, assign fresh singers, and start without anyone rejoining. |
| 9. Check recovery | Refresh the active TV, enable audio again if the browser requires it, and confirm the followers recover. Pair a replacement display and confirm the old one retires. Test a longer song or keep the lobby open beyond 15 minutes to exercise signed-link renewal. |

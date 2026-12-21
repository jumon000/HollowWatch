# Design note

## Product
The starter's services are kept. The backend gained sessions, an event-sourced incident store and a read-only assistant. All types and the `reduce()` function live in `protocol/`.

Simplifications: name + role sign-in with an admin code; JSONL files, no database; one server process; HLS instead of WebRTC when hosted.

## How the test system decides what is correct
It does not trust the app's own claims where it can avoid it.

| Question | Independent source |
|---|---|
| Are the drone positions real and current? | a raw socket "ghost" client records every sample with the simulator's sequence number |
| Do users see the same incident? | the ghost applies the shared `reduce()` to the server's events |
| Did a private message leak? | the websocket frames the other browser received |
| Is the video really playing, and the right one? | the browser's decoded-frame count and network requests |
| Is the record intact? | server verification, after editing the file on disk |
| Can a user act as admin? | a hand-written socket command claiming the role |

## Levels and categories
1. The journey works (journey, idempotency, honesty, accessibility, session).
2. What is shown matches reality under faults (truth, freshness, ordering, video, extensibility).
3. Several people, bad networks, security and the record (consistency, privacy, recovery, permissions, assistant).

## Flakiness and cost
- Waits are on conditions with a deadline; fixed waits are used only where time itself is the thing under test.
- Map tiles are blocked in tests; the simulator is seeded; the assistant is a stub, so runs need no paid service.
- `npm run e2e:calibrate` records how far the display normally trails the server.
- Failures carry screenshots, probe dumps and the failing step.

## What the tests found while building
- A frozen WebRTC video was still labelled live, because the element's clock keeps running. Now judged by decoded frames.
- ffmpeg could not publish to `localhost` on Windows; video never started.
- The harness's own reference client missed events and did not reconnect. Both fixed.

## Tools
Playwright, socket.io-client, YAML scenarios, TypeScript. Written with Claude Code (Claude Sonnet 5.5) in a single agent session. Hollow uses Gemini.

## With two more weeks
Real accounts, a database, tests for unknown bugs (random action sequences checked against the reference model), pixel-level video identity, and a CI run per push.

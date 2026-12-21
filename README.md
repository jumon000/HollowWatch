# Hollow Watch

Live incident response on a drone map: people join an incident, share where they are, mark places, message each other, and review the record afterwards. A second half of the project tests all of it the way a user would experience it, and catches injected bugs.

![Live view](docs/screenshots/drone.png)

## What we built

| Part | What it does |
|---|---|
| Incidents | start, join, leave, end; participant locations; map markers; messages to all or selected people; late join |
| Honest display | every drone value labelled live / delayed / stale; video labelled live only while frames move |
| Review | full timeline, actor and event filters, replay scrubber, tamper-evident record (VERIFIED / BROKEN) |
| Hollow | read-only assistant that only knows what the person asking may see |
| Test system | 26 YAML scenarios, real browsers, independent reference client, HTML report |
| Bug injection | 13 switchable bugs, blind pick with a hash commitment |

## Architecture

```mermaid
flowchart LR
  SIM[Simulator<br/>seeded, stamps every sample] -->|telemetry| BE[Backend<br/>sessions, incidents, ledger]
  BE <-->|socket.io + REST| UI[React + Cesium UI]
  SIM --- MTX[MediaMTX + ffmpeg] -->|WebRTC locally, HLS when hosted| UI
  BE --> LOG[(append-only JSONL<br/>hash chain)]
  E2E[Test harness] -->|drives browsers| UI
  E2E -->|ghost client, record, faults| BE
```

- The server gives every event its order. A client retries with the same event id, so duplicates are dropped.
- One pure `reduce()` in `protocol/` builds the state for the backend, the UI and the test reference model.
- Identity and role come only from a signed token.

**Stack:** TypeScript, React 18, Vite, Cesium, Zustand, Express, socket.io, MediaMTX, ffmpeg, Playwright, Gemini.

## Run it

```bash
npm install
cp .env.example .env        # set ADMIN_CODE; GEMINI_API_KEY is optional
npm run build
npm run serve               # http://localhost:4000
```

Video without Docker needs `MEDIAMTX_BIN` and `FFMPEG_PATH` in `.env`. The original Docker workflow is in [docs/starter-README.md](docs/starter-README.md).

## Test it

```bash
npm test && npm run typecheck   # unit tests
npm run e2e:smoke               # 11 scenarios
npm run e2e:full                # 26 scenarios, report in e2e/reports/
node scripts/bugs.mjs pick      # hide a bug, run the suite, then: reveal
```

Verdicts: **HEALTHY**, **FAILURES** (the product broke an expectation) or **INCONCLUSIVE** (the run could not judge).

## Results

| Measure | Result (local, Windows 11 laptop, 20 Dec 2026) |
|---|---|
| Scenarios on the clean build | 26 of 26 pass (`npm run e2e:full`) |
| Injected bugs caught, one at a time | 13 of 13, each by its targeted scenario |
| False alarms in the scenarios re-run with no bug | none |

Which scenario catches which bug: [docs/bugs.md](docs/bugs.md). How the harness decides what is correct: [docs/design.md](docs/design.md).

## Screens

| | |
|---|---|
| ![Live](docs/screenshots/live.png) **Live.** Map, participants, markers, messages. | ![Drone](docs/screenshots/drone.png) **Drone card.** Freshness per value, extra fields, video. |
| ![Review](docs/screenshots/review.png) **Review.** Verified timeline and replay. | ![Hollow](docs/screenshots/hollow.png) **Hollow.** Answers from the current situation. |

## Limits

- The product requirements document could not be opened, so choices it would decide are marked `PRD-TODO` ([docs/open-questions.md](docs/open-questions.md)).
- No passwords or SSO; anyone with the link can sign in as a user.
- The hosted free instance sleeps when idle and forgets incidents on restart.
- The hash chain shows that a record was edited; it does not prove who wrote it.
- The injected bugs and the scenarios were written by the same author, so 13/13 shows the checks work, not how they would do on unknown bugs.

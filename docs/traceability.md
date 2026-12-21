# Traceability

| Need | Where | Checked by |
|---|---|---|
| Start, join, leave, end | `backend/src/incidents/store.ts` | S01, S02, S16, S19 |
| Participants and locations | `IncidentPanel`, `CesiumMap` | S01, S15, S20 |
| Drone information and freshness | `DroneCard`, `freshness.ts` | S05, S06, S07, S08, S11 |
| Video | `VideoTile`, `whep.ts`, `hls.ts` | S09, S10 |
| Markers | store, map | S01, S12, S14 |
| Messages to all or selected | `Messages` | S03, S13, S17 |
| History and review | `ReviewPage`, `ledger.ts` | S16, S21 |
| Sign-in and roles | `auth.ts`, `LoginPage` | S19, S22 |
| Accessibility and themes | `styles.css` | S04, S23 |
| Assistant | `assistant/index.ts` | S24, S25 |
| Intro | `Splash` | S26 |

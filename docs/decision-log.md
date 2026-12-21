# Decision log

| Decision | Reason |
|---|---|
| Event sourcing with one shared `reduce()` | ordering, late join, review and the test model come from the same rule |
| Client event ids | retries are safe |
| Signed token, no user store | role cannot be claimed by a message |
| Truth stamp `_trace` on drone telemetry | old or reordered samples are detectable |
| JSONL + SHA-256 chain | tamper evidence without a database |
| Video judged by decoded frames | a connection or a clock does not show pictures moving |
| HLS through the backend when hosted | the host offers one HTTP port, no UDP |
| `socket-delay` fault also delays incident commands | success-before-confirmation becomes observable |
| Hanken Grotesk and Martian Mono, self-hosted | no third-party font requests (Satoshi not bundled) |
| No video watermark | left out; video identity is checked from network requests |

## 21 Dec 2026 — alignment with the product requirements (fix.txt F0–F7)
- **Blank/crash screens.** Error boundaries are now per tab (Live, Review), so one tab crashing never blanks the other. Review text is defensive about missing fields. The Review crash and the "creator dropped / Join disabled" reports were not reproducible on a clean app; the creator drop matches Lab bug B12 being armed at the time. Join is now disabled only while a request is in flight.
- **Leftover test data.** The Lab's final reset deletes incidents started since the run began and removes every drone except drone-1…5.
- **Invite links (FR-1.2, 1.3, 1.6).** Each incident has an invite token: HMAC of the incident id under the server secret (43 chars, not guessable), shown to the owner with COPY. `/join/<token>` asks for a name and creates a session scoped to that incident (`inc` in the signed session). The token is sent in a POST body, never in a URL that is logged. Scoped sessions see only their incident (list, events, photos, sync, sockets) and only its attached drones in the UI. Gap: drone telemetry topics are not yet gated per session on the socket.
- **Owner ends (FR-1.5).** Whoever starts the incident is its owner (per incident only). Only the owner may end it, move it, or attach/detach drones. On end, scoped sessions are disconnected, sync is refused, and they see INCIDENT ENDED. Review stays with full sessions; scoped sessions lose it (§6.7).
- **Freshness (§8.1).** One file, `frontend/src/shared/freshness.ts`: Live = age ≤ 2× the stream's expected interval; Delayed = above that up to the stale limit; Stale = more than 10 s (4× the interval for slow streams); Disconnected = the viewer's or the source's connection is lost; Unavailable = no such data. The PRD gives no numbers; these are our choice.
- **Shared picture.** Status and running time, participant connect/disconnect/join/leave with times, owner can move the incident (an event), "So far" summary.
- **Lines and areas (FR-4.3).** An edit is a new version; the old one is shown as superseded and kept in the record. Marks are listed with coordinates in the panel even when the map is unavailable.
- **Photos (FR-4.1, 4.4).** The phone downsizes to ≤1280 px JPEG; the server accepts only JPEG under 900 KB, stores per incident and serves only to its members. Simplification: the server validates but does not re-encode (no image library in the image).
- **Receipts and urgent (§6.4).** Delivered and read are recorded as events per recipient; delivery is re-sent after a reconnect. URGENT shows a banner and beep until one-tap acknowledgement.
- **Not done yet:** simulator events and low-battery warnings in the record, socket-level drone gating, scenarios S26–S34 (bugs B14 and B15 are in place but their catching scenarios are not written yet).

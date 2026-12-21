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

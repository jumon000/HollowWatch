# Injected bugs

Off by default. Enable with `BUGS=B1,B7` in `.env` or the environment, or blind with `node scripts/bugs.mjs pick`. The harness never reads the flag.

| Id | Bug | Caught by |
|---|---|---|
| B1 | A second Join click adds the person twice | S02 |
| B2 | A message looks sent before the server answers | S03 |
| B3 | Freshness counted from arrival, so old data looks new | S07 |
| B4 | A late sample moves the drone back | S08 |
| B5 | Switching drone keeps the previous video | S09 |
| B6 | Video says live while frozen | S10 |
| B7 | Reconnect places the last marker again | S14 |
| B8 | Private messages sent to everyone | S13 |
| B9 | Review ordered by sender clocks and misattributed | S16 |
| B10 | Server trusts the role the client sends | S19 |
| B11 | Verification checks only the last entry | S21 |
| B12 | Refusing location removes you | S20 |
| B13 | Hollow sees other people's private messages | S25 |

| B14 | Ending an incident does not revoke live access (scoped sessions stay connected and can read) | S27 (not yet written) |
| B15 | Invite token is checked for format only, so any well-formed token opens the newest active incident | S26 (not yet written) |

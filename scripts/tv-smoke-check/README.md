# TV smoke check

Checks a TV running TizenTube standalone through its Remote Access page
(TCP 8098). Run it after a release has reached the TVs to confirm it on the
5.5 and the 6.5 TV in a few minutes. Needs Node 18+ on the PC, no packages.

On each TV first: Settings > Remote Access on, and **Allow running code** on
(without it only the status and log checks run). The PIN is shown there.

```
node scripts/tv-smoke-check/smoke-check.cjs --tv 192.168.70.115=1234 --tv 192.168.70.169=5678
node scripts/tv-smoke-check/smoke-check.cjs --tv 192.168.70.115=1234 --play <videoId>
```

| Check | How |
|---|---|
| reachable | `/api/status`: service uptime, memory, sockets |
| log errors (buffer) | `ERROR` lines already in the log buffer (WARN only) |
| version | `window.__ttVersion` (log line as fallback) against `--expect`, or the latest npm version |
| startup check | `window.__ttInternals` from `internalsCheck.js`: names missing at boot and at the first video |
| page: Home / Subscriptions / Library | opens each with `resolveCommand` and waits up to 20 s for tiles |
| playback | only with `--play <videoId>`: the video's time has to move on its own within 45 s |
| log errors (during check) | `ERROR` lines logged while the check ran |

Exit code 0 = nothing failed, 1 = a check failed, 2 = bad arguments.

It changes no settings and nothing on the account, but opening pages moves the
TV's UI (it ends on Home), and `--play` puts the video into the watch history,
so playback is opt-in. A wrong PIN counts towards the TV's lockout (10 wrong
PINs lock the PC out for 10 minutes, 30 within an hour from anywhere lock the
page until a New PIN is made on the TV); the script stops that TV at the first
401. `--tv` must be the TV's IP address: the page refuses any other `Host`.

# Standalone mode history (2026-08 to 2026-10)

This is the investigation log for standalone mode's install and runtime
problems, moved out of `AGENTS.md` "Known issues". It is kept as a record of
what was tried and what was disproven. None of it describes the code as it is
now. For the current state and the open issues, read
[`AGENTS.md` "Known issues"](../AGENTS.md#known-issues).

Parts of this log name things that were removed later:

- The PC log receiver (`scripts/log-receiver`, TCP 3030), the service's
  `DEFAULT_LOG_HOST`/`DEFAULT_LOG_PORT`, the `logServerHost`/`logServerPort`
  settings, the RED-key host/port fields and the "Remote Log Server" settings
  item. Remote access (TCP 8098, `standalone/service/remoteAccess.js`) and
  syslog replaced them; see `logServer.js` and `remoteAccess.js` in the
  `AGENTS.md` feature map.
- The TizenBrew `127.0.0.1:8081` log relay.

Do not reopen anything here without a new on-device log.

## Standalone `.wgt` install failure — resolved (2026-08-02)

It took several disproven theories to get there:

1. Signing with `tizenjs` (unofficial community packaging tool) + its
   auto-downloaded distributor cert → installed fine as an *update* but
   was rejected on a fresh install (`invalid certificate chain`). Root
   cause was assumed to be the cert's expiration (Samsung's public sample
   cert, expired 2022) — **disproven**: a sibling project in this same
   author's ecosystem (`TizenYouTube`) installs fine fresh using that
   *exact same expired cert*, just packaged with official Tizen Studio
   instead of `tizenjs`.
2. Switched to Samsung's official Tizen Studio CLI (`tizen build-web` +
   `tizen package`), matching the working sibling projects
   (`TizenBrew`, `TizenBrewInstaller`, `TizenYouTube` all use it) — the
   structurally correct approach. Packaging then hit
   `CertificationException: Invaild password` while loading the author
   certificate, even though the same password/cert worked fine via
   `tizenjs`.
3. Attempted fix: re-encrypt the author `.p12` to an older,
   Java-compatible PKCS#12 cipher (`PBE-SHA1-3DES`) before Tizen Studio
   reads it, since Tizen Studio's bundled Java crypto can't read modern
   OpenSSL 3.x's default AES-256 PKCS#12 encryption. Didn't resolve it on
   its own — the `-legacy` flag needed for that re-encrypt/export step
   was missing from the *earlier* decrypt-to-PEM step too, so the
   pipeline still failed reading the incoming cert before it ever got to
   re-encrypting it.
4. **Actual fix, two parts:**
   - Build-side: add `-legacy` to *both* `openssl pkcs12` invocations
     (decrypt-to-PEM and re-encrypt-to-export), not just the export one —
     some freshly-generated certs' PKCS7 "Encrypted data" bag uses
     `RC2-40-CBC`, which OpenSSL 3.x's default provider can't even read
     without `-legacy`, independent of the AES-256/3DES issue above.
   - Cert-side: the specific `.p12` reused from the `TizenYouTube` sibling
     project (see point 1) never actually worked *as an install*, even
     after the build-side fix — a **fresh, dedicated** author certificate
     (never used to install a different app on the same TV) was required.
     Reusing a cert across different installed apps on one TV appears to
     cause on-device install problems distinct from any build/signing
     error — consistent with this repo's existing convention of never
     reusing app identities/certs across projects (see `AGENTS.md` "Conventions"). Generate a new cert per app, don't reuse one from another
     project even if it builds/signs without error.
   - Also worth knowing: GitHub's **Re-run failed jobs** stays pinned to
     the workflow file as it existed at that run's original commit — it
     will *not* pick up a workflow fix merged afterward. Use **Run
     workflow** (`workflow_dispatch`) or a new tag to actually test a fix.

## Standalone runtime issues on-device — no longer reproducing (2026-10-03)

The cause was never isolated. Standalone has been in daily use on both TVs
since 2026-10-03. Several fixes below are marked "not yet retested
on-device"; daily use has exercised them, but no single change was shown to
be the fix, so the log is kept in full. It is kept because an unexplained
fix can come back.

Originally reported 2026-08-02 after the install issue above was fixed:
- **Tizen 5.5:** app shows the TizenTube splash + loading bar, then hangs
  indefinitely — never finishes loading. Also reproduces with upstream's
  own published build, so this isn't a regression from anything in this
  fork; likely an old-WebKit-engine incompatibility somewhere in the
  proxy/injection path. Not yet root-caused.
- **Tizen 6.5:** regression specific to this fork's standalone build —
  upstream's `.wgt` works fine on the same TV, but this fork's build
  crash-loops: after a TV reboot the app opens then immediately closes;
  on subsequent launches it loads then restarts, repeating; sometimes it
  fails to open at all.

  **Babel transpilation ruled out.** This fork's `standalone/service/` had
  a Babel transpile step (PR #607) that ran over the *entire*
  `standalone/service/` directory including `node_modules` (minus a
  handful of excluded packages), transpiling `express` and its ~30
  transitive dependencies — code never written or tested with that in
  mind, and it never actually fixed the Tizen 5.5 hang it was added for.
  Reverted back to upstream's approach (`ncc`-bundle `index.js` directly,
  no Babel) and retested on-device — **no change on either TV**, so Babel
  was not the (or not the only) cause of either issue. Both problems are
  still fully open.

  **Next step: remote logging added for standalone mode** (2026-08-02),
  specifically to stop guessing blind. `standalone/service/index.js` now
  self-logs its own lifecycle (process start, `app.listen`
  success/error, DIAL service `require()` success/error, `uncaughtException`/
  `unhandledRejection`, proxy errors, first `/tv` request received) to a
  hardcoded `DEFAULT_LOG_HOST`/`DEFAULT_LOG_PORT` (currently
  a PC on the LAN, port `3030`) — unconditional, no reliance on the page/userscript
  ever loading, since the 6.5 crash happens before that point. The
  userscript's existing `logServer.js` also gained a standalone-mode path
  (`POST /tizentube/log` on the local service, which relays to
  `logServerHost`:`logServerPort`, configurable via the RED-key theme
  overlay) for once the page *does* load. Same `/tv-log` payload shape as
  TizenBrew's `remoteLogger.js`, so the receiver script at
  `scripts/log-receiver/receiver.ps1` works unmodified for both.

  **Tizen 6.5: DIAL service crash fixed, but that wasn't the whole story.**
  `dist/service.js`'s DIALServer constructor was throwing
  `crypto.getRandomValues() not supported` (uuid's browser-targeted rng,
  no Web Crypto on Tizen's old Node service runtime) — fixed by
  polyfilling `global.crypto.getRandomValues` with Node's own
  `crypto.randomBytes`. Confirmed via a real device log: `dist/service.js`
  now loads cleanly. But the user then clarified the actual observed
  pattern more precisely: **both TVs fail to send any logs (or reach the
  service) on the very first launch, and only work after the app
  auto-relaunches once** — 6.5 reliably gets through that one retry, 5.5
  never does (matches the original bug report: the splash/progress bar
  just hangs forever on 5.5). So this looks like a **first-launch
  service-startup timing race**, not (only) the DIAL crash.

  Comparing `standalone/config.xml` against `TizenBrew`'s own config.xml
  — TizenBrew reliably starts its service on *both* TVs, no retry needed —
  found it has a `<tizen:app-control>` block with Samsung's
  `eden_resume` operation and `reload="disable"` that ours was completely
  missing, plus `recorder`/`mediacapture`/`unlimitedstorage` privileges
  that PR #608 had removed as "unused" (present in both TizenBrew's and
  upstream's TizenTube's config.xml — removing them may have affected
  more than privilege gating). Added the `app-control`/`eden_resume` block
  and restored those three privileges to match. Also restructured
  `standalone/service/index.js` so logging infrastructure (which only
  needs Node's core `http` module) is set up *before* requiring
  `express`/`node-fetch`/`./injector.js`, with each of those requires
  wrapped individually (`safeRequire`) — previously, if any of those threw
  synchronously (plausible on 5.5's much older Node, since these packages
  likely assume newer Node APIs no amount of transpilation can add), it
  would happen before any logging existed to catch it, which is
  consistent with 5.5's total blackout. **None of this is confirmed
  on-device yet** — next session needs a real retest on both TVs to see
  whether first-launch startup is now reliable, and if 5.5 still produces
  zero logs, whether `safeRequire`'s per-require logging finally shows
  which one fails there.

  Also found at the time: `app.onRequest is
  not a function` fired repeatedly every launch (from Tizen's own service
  runner). Since fixed: `standalone/service/index.js` now exports
  `onRequest` (also used for the `ttReattach` service restart); and one `Cannot find context with
  specified id` from the CDP injector, a normal context-invalidation race
  that seems to resolve itself once a fresh execution context appears.
  Neither is proven unrelated to the retry-need — worth re-reading the
  log after the startup-timing fixes above land, not assumed irrelevant.

  **Standalone-mode detection was also wrong for the CDP-injection path.**
  `window.location.hostname === 'localhost'` (used by `logServer.js` and
  the RED-key theme overlay in `mods/ui/ui.js` to decide whether to show/
  use the standalone log relay) only covers the *proxy* path. The
  CDP-injection path (`injector.js`) navigates Cobalt directly to real
  `https://youtube.com/tv` — this TV has debug mode reachable, so it
  always uses that path — meaning `hostname` is never `'localhost'`
  there, so the host/port fields never showed and page-level logs never
  sent (they fell through to the TizenBrew-only branch, which has nothing
  listening on `127.0.0.1:8081` in pure standalone, and silently
  queued/dropped). Fixed by having `injector.js` set `window.__ttStandalone
  = true` before evaluating the userscript, and checking that in addition
  to the hostname in both places.

  **Confirmed on-device (2026-08-02): the mixed-content risk was real.**
  Host/port showed correctly and a manual test log appeared in
  TizenTube's own on-screen debug console (unrelated to network delivery),
  but nothing reached the PC receiver — the direct fetch from
  `https://youtube.com` (page origin) to `http://localhost:8099` (target)
  is cross-origin *and* HTTPS-page-to-HTTP-target, which Cobalt blocks
  silently. Fixed by not attempting that fetch on this path at all:
  `logServer.js` now pushes into `window.__ttLogQueue` instead (tagged
  with `__ttLogHost`/`__ttLogPort`), and `injector.js` drains it once a
  second over the same CDP connection already open for injection
  (`pollLogQueue`, threaded through `startDebugger`/`connectToDebugger`) —
  same technique TizenBrew's own service uses for the equivalent problem.
  The proxy path (`hostname === 'localhost'`) is unaffected — same-origin
  plain HTTP, no restrictions — and still uses the direct fetch.

  **Found a bug in `pollLogQueue` itself (2026-08-03), via a #631 retest
  on Tizen 6.5 that still hung after "Taking CDP-injection path."** The
  `setInterval` had no lifecycle tied to the CDP connection it depends
  on — once that connection closed (page navigation, app exit, etc.),
  every subsequent tick threw an unhandled `WebSocket.send... not
  opened` rejection on the *same* `Chrome.send`/`enqueueCommand` path
  the real userscript-injection `evaluate()` call uses. Timing lined up
  exactly with the poll's first tick, not the injection call itself.
  Fixed two ways: the interval now clears itself on the client's
  `'disconnect'` event, and as a defensive fallback (in case that event
  doesn't fire reliably) after 3 consecutive failures; it also no longer
  starts immediately alongside `Page.navigate()` — only after the first
  successful injection `evaluate()`, so it can't interfere with that
  critical early window at all, by construction rather than just cleanup.
  **Not yet retested on-device — for either this fix or the CDP delivery
  mechanism itself.** Note: the pre-existing `Cannot find context with
  specified id` / `not opened` timing races in the injection handshake
  itself (separate from this polling bug) were already known and
  unresolved before any of this logging work existed — this fix removes
  one source of instability but may not be the whole story for why 6.5's
  CDP handoff still isn't fully reliable.

  **Separately found, on Tizen 6.5 (2026-08-03): a real dead-end bug in
  `useInjectorOrProxy()`, unrelated to anything above.** A device log
  showed `getState` returning `{"canConnectToDaemon":true,"isConnecting":
  true}` — a state `standalone/index.html`'s `if (canConnectToDaemon &&
  !isConnecting) {...} else if (!canConnectToDaemon) {...}` had no branch
  for at all, so it silently did nothing. `isConnecting` is a
  module-level variable in `injector.js`, only ever reset to `false`
  inside a *successful* CDP connection callback — if an attempt stalls
  (the ADB shell command never produces a `debug` line, or
  `connectToDebugger`'s own connection retry loop never succeeds), it
  stays `true` forever, and since the service is a long-running
  background process that survives the foreground app closing/reopening,
  this stuck state persisted across every subsequent launch until a full
  TV reboot killed the service process — matching exactly what was
  reported (hangs after `getState`, only clears on TV reboot). Fixed two
  ways: `index.html` now retries (`setTimeout(useInjectorOrProxy, 1000)`)
  instead of silently doing nothing on `canConnectToDaemon && isConnecting`;
  `injector.js` now sets a 20s safety timeout when `isConnecting` is set
  `true` that force-resets it, bounding the worst case instead of a
  permanent hang.

  **Confirmed on-device (2026-08-03) that this retry logic works** — a
  6.5 log showed the retry loop firing every second and correctly
  recovering once the 20s timeout reset `isConnecting`. But the *next*
  debug-launch attempt then hit `Uncaught exception: ReferenceError:
  packet is not defined` in `AdbHostClient._onPacket`, followed by
  `ECONNRESET`, and the app never actually opened — a **regression from
  the blanket `"use strict"` prepend above**. `adbhost`'s own bundled
  code does `packet = this._packet;` with no declaration at
  `_onPacket`'s first line — a genuine pre-existing bug in that package,
  harmless in sloppy mode (silently creates an implicit global) but a
  `ReferenceError` in strict mode. Patched via a build-time regex in
  `build-service.js` (`packet = this._packet;` → `var packet = ...`),
  the same pattern already used there for two other bundle post-processing
  fixups. **Not yet retested on-device — for either the isConnecting fix
  or this one.**

  **Also added: earlier diagnostics for Tizen 5.5's still-total
  blackout.** All service-level self-logging lives inside
  `standalone/service/index.js`, which only runs once the service
  actually starts — if the *service* itself never starts on 5.5 (or
  `launchAppControl`'s callback never fires at all), none of that logging
  ever gets a chance to run. `standalone/index.html` now has its own
  minimal `sendLog()` (plain `fetch`, hardcoded to the same default
  receiver, no dependency on the service) logging at the earliest
  possible points: script start, right before `launchAppControl`, inside
  both its success and error callbacks, and at each branch of
  `useInjectorOrProxy()`'s `getState` resolution.

  **This diagnostic paid off (2026-08-02): on Tizen 5.5, all of
  `index.html`'s own log lines arrive fine — script start,
  `launchAppControl` success, `useInjectorOrProxy()` called — but
  `getState` fails every single time with `Failed to fetch`, across many
  rapid retries (the "progress bar keeps resetting" the user described
  is `index.html`'s own `window.location.reload()` firing every ~1.5s).
  Critically, not one single `[StandaloneService]` log line ever
  appeared — not even the very first one, which is the first statement
  after `require('http')`. Since that's wrapped in nothing but plain
  top-level code, the only way for it to never fire is if
  `service/dist/index.js` never got that far — most plausibly, Node
  failed to *parse* the file at all. A parse-time `SyntaxError` happens
  before any code in that file runs, including its own try/catch, so it
  can't self-report — and the huge `ncc` bundle includes not just this
  app's own code but all of `express`/`node-fetch`/`adbhost`/
  `chrome-remote-interface`'s code too, none of which was written with
  Tizen 5.5's older Node in mind.**

  Fix attempt: split the service entry into two files.
  `standalone/service/bootstrap.js` is deliberately plain ES5 (`var`/
  `function`, no arrow functions/template literals/const/destructuring)
  and is copied through to `dist/index.js` *unmodified* — no `ncc`
  processing, so it can't itself be the thing that fails to parse. It
  `require()`s the real bundle (now built to `dist/bundle.js` instead of
  `dist/index.js`) inside a try/catch. A `SyntaxError` while parsing a
  *required* file **is** catchable by the requiring file, unlike a parse
  error in the top-level file being executed — so if the bundle still
  fails to parse on 5.5, this should now at least produce one loggable
  line (`require('./bundle.js') FAILED: ...`) instead of total silence.
  **Confirmed on-device (2026-08-02) — the bootstrap paid off immediately.**
  `bootstrap.js starting, node v4.4.3` logged successfully, then:
  `require('./bundle.js') FAILED: SyntaxError: Block-scoped declarations
  (let, const, function, class) not yet supported outside strict mode`.
  A well-known Node 4.x V8 limitation: block-scoped `let`/`const`/
  `function`/`class` only work inside strict-mode code on that engine.
  `ncc` wraps each bundled module in its own function, so one module's
  own `"use strict"` (e.g. this app's `index.js`) doesn't cover sibling
  modules like `express`/`node-fetch`/`adbhost`/`chrome-remote-interface`,
  most of which don't declare it themselves. Fixed by prepending
  `"use strict";` as the literal first line of the *entire* bundled
  output in `build-service.js` — nested functions lexically inherit
  strict mode from their enclosing scope, so one directive at the true
  top of the file covers every bundled module.

  **Retested (2026-08-03): fixed that specific error, but not the whole
  problem — a *different* parse error surfaced next:**
  `SyntaxError: Unexpected token {`, no line number available (V8
  doesn't attach one to a parse-time error thrown this way). Forcing
  strict mode only fixed the one class of syntax it specifically
  targets; there's evidently at least one more ES6+ construct somewhere
  across the ~30 bundled dependencies that Node 4.4.3's parser rejects
  outright, strict mode or not. Also caused a real regression on Tizen
  6.5 — see the `adbhost` `packet` bug fix above; forcing strict mode
  turns other packages' latent sloppy-mode-only bugs into hard failures.

  **Resolved (2026-08-03): user chose to reintroduce Babel, deliberately
  differently from the previous attempt.** The original Babel step
  (reverted earlier — see above) ran Babel over the *whole*
  `standalone/service/` source tree, including `node_modules`, *before*
  bundling — that transpiled `ncc`'s own huge internals (~25 minute
  builds) and crash-parsed unrelated test fixtures elsewhere in
  `node_modules`. This time, `build-service.js` runs Babel on the
  *already-bundled* single output file instead, targeting `node: '4.4.3'`
  specifically via `@babel/preset-env`. The final bundle contains
  neither `ncc`'s own tooling nor any test fixtures — only the runtime
  code paths `ncc` already tree-shook down to — so neither previous
  problem applies. Verified locally: build completes in seconds, output
  has zero `regeneratorRuntime` references (no reachable async/await
  needing it), and manual inspection confirmed no real `let`/`const`/
  arrow-function syntax survives (only false-positive substring matches
  inside comments/JSDoc/embedded JSON documentation strings, e.g.
  `chrome-remote-interface`'s bundled protocol definitions). The earlier
  "use strict" prepend and `adbhost` patch are both kept (order:
  regex fixups → Babel → "use strict" prepend on Babel's output) — Babel
  should make the strict-mode prepend largely redundant now (its
  Node-4-targeted output uses `var`, not `let`/`const`), but it's
  harmless to keep, and it already caught one real latent bug
  (`adbhost`'s own undeclared `packet` assignment) by turning a silent
  sloppy-mode footgun into a loud, fixable error.

  **Confirmed on-device (2026-08-03): this fully solved Tizen 5.5's
  parsing problem.** `bootstrap.js starting, node v4.4.3` →
  `bundle.js required successfully` → `Standalone service listening on
  127.0.0.1:8099` — no more SyntaxErrors of any kind. 5.5's standalone
  service now starts reliably.

  It surfaced the *next* problem in the chain, though, common to both
  TVs: once `getState` resolves and the CDP-injection handoff begins,
  a device log showed `Unhandled rejection: Error: 'Page.setBypassCSP'
  wasn't found` — Cobalt's CDP implementation on this device doesn't
  support that protocol method at all — immediately followed by the
  same `not opened` / `ECONNRESET` pattern seen on 6.5 in every log so
  far, even ones from before any of this session's logging/fixes
  existed. Compared against TizenBrew's own `debugger.js` (reliably
  works on both TVs): it **never calls `Page.navigate()` or
  `Page.setBypassCSP()` at all** — it attaches to a YouTube TV instance
  already launched through normal means and injects via a script tag
  (with an eval-based fallback for Trusted Types), whereas
  `injector.js` spawns a *fresh* debug-mode instance via ADB and
  immediately drives its navigation via CDP — a structurally different,
  more timing-sensitive sequence TizenBrew's architecture sidesteps
  entirely. Fixed the immediate bug (both `Page.navigate()` and
  `Page.setBypassCSP()` had no error handling, so either failing
  produced an unhandled rejection) and made `setBypassCSP` explicitly
  non-fatal — injection here is `Runtime.evaluate()` of the userscript
  text directly, not a page-loaded `<script src>` that CSP would
  actually block, so that call was likely never load-bearing for this
  approach in the first place.

  **Real breakthrough (2026-08-03), from a `Clear Cache`/`Clear Data`
  experiment the user ran on-device.** Both TVs showed the exact same
  pattern: standalone works *exactly once* after any cache clear, then
  breaks on every subsequent launch until the cache is cleared again —
  reproduced repeatedly on both. Critically, a full TV **reboot alone
  did not fix it** (rules out anything in-memory — `isConnecting`, the
  CDP connection, any Node process state — none of that survives a
  reboot anyway), only clearing the app's cache did. This happens on
  the pure CDP-injection path (real `youtube.com`, no proxy/URL-
  rewriting involved at all), so it's not this app's own rewriting
  logic either.

  This explains *why TizenBrew doesn't hit this*: its `debugger.js`
  never calls `Page.navigate()` — it attaches to the actual native
  YouTube TV app, launched fresh each time through Tizen's own normal
  app-launch mechanism, a completely separate Tizen application with
  its own isolated WebView profile that the platform tears down and
  recreates properly on each launch. This app's approach is
  structurally different: `Page.navigate()` redirects the *same*
  WebView instance belonging to this app's own package
  (`krx3dTtSt1.TizenTubeStandalone`) to `youtube.com/tv` rather than
  launching a genuinely separate app — every relaunch reuses the same
  on-disk cache/profile tied to this app's package ID. First navigation
  is a clean cold load (works); the second reuses a now-warm cache from
  the previous run, and something about that warm cache breaks YouTube
  TV's own initialization.

  First fix attempt: `client.Network.setCacheDisabled({ cacheDisabled:
  true })` before `Page.navigate()`. **Confirmed on-device: did not
  resolve it** — a genuinely fresh app update ("worked once, broke
  again on reopen, cache-clear fixes it") reproduced the exact same
  pattern. Root cause of why: `setCacheDisabled` only stops *new*
  caching for the current session going forward — it does nothing about
  what's already cached/stored from the previous run, which is exactly
  what a stale second load would be reading. Also, the user separately
  found that on Tizen 5.5, clearing cache alone sometimes wasn't
  enough — clearing *data* (not just cache) was sometimes required —
  meaning this may not be HTTP-cache-only, and could involve
  localStorage/cookies/IndexedDB/service workers too, none of which
  `Network.setCacheDisabled` touches.

  Second fix attempt (2026-08-03): actively **clear** cache/cookies/
  storage before navigating, rather than just disabling new caching —
  replicating what the user's manual Clear Cache/Clear Data TV action
  does, programmatically, on every single launch. Chain (each step
  independently non-fatal, all proceed to `Page.navigate()` regardless
  of outcome — `Page.setBypassCSP` already turned out not to exist on
  this Cobalt CDP implementation, other domains may be similarly
  incomplete): `Network.enable()` → `Network.setCacheDisabled()` →
  `Network.clearBrowserCache()` → `Network.clearBrowserCookies()` →
  `Storage.clearDataForOrigin({ origin: 'https://www.youtube.com',
  storageTypes: 'cookies,local_storage,indexeddb,cache_storage,
  service_workers,websql' })` (only attempted if the `Storage` domain
  exists on this client at all) → then `Page.navigate()`, which now
  waits for this whole chain rather than firing immediately alongside
  it. **Confirmed on-device: did not resolve it either** — same
  "works once, breaks on reopen" pattern reproduced again on retest.

  **Reframing (2026-08-03), from a genuinely new piece of evidence: the
  user reported TizenBrew — a completely separate app/service, sharing
  no code with this one — hits the identical "closes itself, needs
  several relaunches before it works" pattern when this is happening.**
  That rules out anything specific to *this app's own code* as the sole
  cause of the underlying flakiness; it points at something systemic in
  how the SDB debug daemon / Cobalt's CDP session handling behaves
  across successive debug-session requests, possibly a limited/shared
  per-device resource (the user's own hypothesis, and a plausible one:
  a debug session or port this app fails to release could starve
  *any* app's next attempt, not just its own — clearing cache/data
  likely force-kills this app's service process, releasing whatever it
  was holding).

  The architectural difference that actually matters, revisited:
  TizenBrew's `debugger.js` retries internally (up to 15 attempts, with
  a session-id-supersession scheme so old retry loops abort cleanly
  once a newer one starts) entirely on its own — the user doesn't do
  anything except keep the app open. This app's `index.html` instead
  calls `tizen.application.getCurrentApplication().exit()` immediately
  after *triggering* the debugger, with no confirmation it actually
  succeeded — if that attempt then fails, there's nothing left alive to
  retry from, so the user has to manually relaunch the whole app every
  single time (the "reopen ~5 times" they were doing).

  Fix: ported the same pattern into `injector.js`.
  - `_activeSessionId` + a `sessionId` threaded through `startDebugger`/
    `connectToDebugger`: a fresh top-level call supersedes any retry
    loop still in flight from a previous one; superseded attempts abort
    silently (checked before acting at every async boundary: after
    `canConnectToDaemon()`, on ADB stream connect, on CDP connect, in
    the connectivity-retry catch).
  - Up to `MAX_RETRY_ATTEMPTS` (10) automatic retries at
    `RETRY_DELAY_MS` (750ms) apart, triggered by `retryOrGiveUp()` from:
    CDP disconnecting before injection succeeded, the injection
    `evaluate()` call failing, or `Page.navigate()` failing. All of this
    happens entirely service-side — the foreground app has already
    exited by the time these fire, so no user action is needed for a
    retry to happen at all.
  - `isConnecting`'s 20s safety-timeout is now re-armed on every retry
    attempt (not just the first), so the timeout window scales with the
    actual retry budget instead of assuming one attempt is enough.
  - Explicit cleanup on every failure path, not just relying on the
    natural `'disconnect'` event (which doesn't fire if an `evaluate()`
    call rejects without the connection itself dropping): the CDP
    `client.close()`s before retrying, and the ADB stream now always
    gets ended (a 5s fallback timeout in addition to the existing
    success-path `.end()`) — previously it only ended inside the
    `dataString.includes('debug')` branch, leaving it open indefinitely
    on any attempt where that never matched. This is the part directly
    responding to the user's leaked-resource hypothesis — if true, this
    should also reduce how often TizenBrew needs multiple relaunches
    during the same broken window, not just this app.

  **Not resolved — reframed (2026-08-03), twice.** First finding: tested
  on-device, with Host PC IP set to anything other than `127.0.0.1`, the
  proxy path connects reliably on both Tizen 5.5 and 6.5 — clean
  `getState` → `Taking proxy path` → `Received GET /tv` every time, no
  connection errors, no retries needed. This looked like a strictly
  better result than any CDP-path fix achieved and was initially
  documented as "the fix" (prefer proxy, avoid `127.0.0.1`).

  **That guidance was wrong, or at least incomplete — corrected the same
  day.** The user then hit video playback stopping entirely on the
  proxy path, with a YouTube verification QR code matching
  upstream reisxd/TizenTube#561 ("Standalone: unable to play any
  video" — worked the first day, broke the next, TizenBrew's own
  unproxied path unaffected throughout). Checked the actual upstream
  commit that's supposed to have addressed this
  (`c497c0590800e0474b198bbfcde77dcfc37f8ad0`) — it turns out to be the
  commit that *introduced* `injector.js` in the first place (added
  fresh, 70 lines, nothing in the proxy code touched at all), with the
  commit message: *"Since fixing #555 and #561 would be starting a cat
  and mouse game between me and YT, I think it's better to do it the
  old way, aka the TizenBrew way."* In other words: upstream didn't fix
  the proxy path's YouTube-detection problem, they built an entirely
  separate path (CDP injection, real direct connection, no rewritten
  traffic) specifically to avoid needing to. The proxy path's
  reliability finding above is real (connection-level), but it doesn't
  mean the proxy path is actually the better choice — it has a
  separate, YouTube-server-side, likely structurally unfixable failure
  mode (breaks *already-working* video playback, not just launch) that
  the CDP path doesn't have at all.

  **Net effect at the time (2026-08-03): neither path was simply "the
  answer."** CDP was connection-unreliable (this session's whole
  investigation, several genuine fixes landed, not fully solved). Since
  2026-10-03 the CDP path's "works once" failure no longer reproduces —
  see the top of this section. Proxy connects reliably but
  can silently stop video playback via YouTube's own bot detection,
  which isn't something fixable by patching our own code — it's why
  upstream moved away from it. README.md now documents both failure
  modes explicitly instead of recommending one path over the other.
  Continuing to harden the CDP path (matching upstream's own direction)
  is probably the more sustainable direction than trying to out-guess
  YouTube's detection on the proxy path — but that's not yet a settled
  decision, just the more defensible one given upstream's own
  experience.

  Trade-off surfaced along the way, independent of which path "wins":
  TizenBrew and TizenBrewInstaller (separate repos, separate apps)
  apparently *also* require Host PC IP `127.0.0.1` for their own local
  SDB-based mechanisms (TizenBrewInstaller needs it to install/update
  packages) — so a TV configured for standalone's proxy path can't use
  those without switching Host PC IP back and forth. A PC-side
  installer script (`scripts/pc-installer/`) was started as a workaround
  for the install/update case (committed 2026-12-09). TizenBrew's own CDP
  injection has no equivalent workaround; whether it needs one is a
  separate, cross-repo question, not resolved here.

  Also fixed while investigating: `standalone/index.html`'s
  `launchAppControl` error callback previously only showed an `alert()`
  and stopped — confirmed on-device, right after a TV reboot,
  `launchAppControl` can genuinely fail once (Tizen's own service-launch
  subsystem still warming up; took ~5s to succeed vs. the usual <1s in
  every other observed launch) and require a manual close/reopen to get
  past. Now retries automatically after 1s, matching the pattern the
  `getState`-fetch-failure path already used.

  Also added, per user request: a read-only `Receiver: {{host}}:{{port}}`
  subtitle on the native "Remote Log Server" settings menu item (`mods/ui/
  settings.js`, `en.json`/`de.json`), since the native TV settings menu has
  no free-text entry — editing the actual host/port still only happens via
  the RED-key theme overlay.

# AGENTS.md — TizenTube (KrX3D fork)

This file is for AI coding agents (and humans) working in this repository. It
describes the actual current state of the codebase — keep it in sync when
you make structural changes. A stale version of this file is worse than no
file at all: update it in the same PR as the change that makes it stale.

## What this project is

TizenTube is an ad-blocking / SponsorBlock-enabled mod for the YouTube TV app
on Samsung Tizen TVs. It ships as a userscript (`dist/userScript.js`) that
gets injected into YouTube TV's page context, plus a small DIAL service
(`dist/service.js`) that lets the app be cast/launched.

This is `KrX3D/TizenTube`, a fork of `reisxd/TizenTube`. It has diverged
substantially — do not assume upstream's code, conventions, or file layout
still apply; verify against this repo directly.

There are **two independent ways this mod actually reaches a TV**, and
they matter for understanding "what code path am I changing":

1. **TizenBrew-injected (the original, still primary path).** A separate
   host app, [TizenBrew](https://github.com/KrX3D/TizenBrew), uses Chrome
   DevTools Protocol to inject `dist/userScript.js` directly into Cobalt's
   (YouTube TV's browser engine) JS context. TizenBrew is not part of this
   repo. The published npm package (`@krx3d/tizentube2`) is what TizenBrew
   fetches — see "npm publish" below.
2. **Standalone mode (`standalone/`).** A self-contained, separately
   installable Tizen app that doesn't need TizenBrew at all. See
   "Standalone mode" section below — it's non-trivial and has its own
   quirks. It is the path in daily use (see "Known issues").

Both paths ultimately load the *same* `mods/userScript.js` bundle from the
npm CDN at runtime — standalone mode does not bundle a copy of the mod
into its `.wgt`. So most feature work in `mods/` automatically applies to
both paths without any standalone-specific changes.

## Repo layout

```
package.json                 # root — published to npm as @krx3d/tizentube2
README.md
AGENTS.md                    # this file
docs/standalone-history.md   # 2026-08..10 standalone install/runtime investigation (history only)
dist/                        # build output, partially committed (see CI section)
  userScript.js              # built mod bundle (mods/ → rollup)
  service.js                 # built DIAL service (service/ → rollup)

mods/                        # the userscript — THIS IS WHERE MOST FEATURE WORK HAPPENS
  package.json                (package name: @tizentube/mods, not published itself)
  userScript.js               # entry point: imports every feature/ui module
  config.js                   # config schema + configRead/configWrite/configChangeEmitter
  resolveCommand.js           # central dispatcher: opens modals, changes client settings, etc.
  rollup.config.js
  tiny-sha256.js, domrect-polyfill.js, spatial-navigation-polyfill.js
  features/                   # one file per feature (see "Feature map" below)
  ui/                         # settings menu, themes, custom player UI, etc.
  translations/
    index.js                  # i18next init
    i18nResources.js          # registers every resources/*.json file
    language-names.js
    resources/*.json          # 27 language files — see "Translations" section
  utils/
    log.js                     # appendFileOnlyLog / appendVisibleLog — the shared structured log
                                # (file log, syslog, remote access page, on-screen console)
    page.js                    # detectCurrentPage / detectPageFromResponse / detectAndStorePage
    tileItem.js                # getItemVideoId / getItemTitle / channelNameOf for any tile renderer shape
    lockupViewModel.js         # the one place that knows the lockupViewModel tile shape
    uploaderLookup.js          # fetchUploader(videoId): channel name and handle through oEmbed
    logCategories.js           # log categories (logCategories config) and verbosity
    syslog.js                  # syslog sender (via the standalone service)
                                # fetchBrowseRaw stays in features/playlistBatchCollect.js: it needs
                                # the browse context/headers and raw-fetch flag that module's hooks own
    ASTParser.js               # esprima/estraverse-based pattern finder, used to
                                # locate YouTube's internal functions/classes that
                                # aren't exposed by name (YouTube's TV app code is
                                # minified/obfuscated and changes over time)

service/                     # DIAL service (cast/launch support) — separate from mods/
  service.js
  rollup.config.js
  package.json

standalone/                  # standalone installable app — see "Standalone mode" below
  config.xml                  # Tizen app manifest — app id: krx3dTtSt1.TizenTubeStandalone
  index.html                  # loading screen, decides injector vs proxy path
  icon.png, icon_16b9.png
  preview/preview.js          # PreviewService: publishes the TV home bar row (Smart Hub Preview) from
                                # tt-home-bar-preview.json and exits; plain ES5, copied as-is (Node 4.4.3)
  service/                    # standalone's own local proxy + CDP injector (NOT mods/'s service/)
    index.js                  # Express proxy: rewrites youtube.com/tv, injects userscript <script> tag
    injector.js               # CDP-based injector (same technique TizenBrew itself uses)
    remoteAccess.js           # LAN page on 0.0.0.0:8098 (PIN): live log buffer, optional JS eval in the
                                # page via injector.evaluateInPage. Core modules only, created early in
                                # index.js so its buffer catches startup. 8099 stays on 127.0.0.1.
    bootstrap.js               # plain ES5 (no ncc/bundling) — copied through as-is to dist/index.js,
                                # the actual tizen:service entry point. require()s dist/bundle.js
                                # (the real ncc bundle of index.js/injector.js/express/etc, output
                                # to a *different* filename on purpose) inside a try/catch, so a
                                # SyntaxError while Node parses that huge bundle — which can't be
                                # caught from inside the bundle itself, since parse errors happen
                                # before any of that file's own code runs — is at least catchable
                                # and loggable here. See docs/standalone-history.md re: Tizen 5.5.
    build-service.js          # ncc-bundles index.js, regex-patches known bundled-dep bugs, Babel-
                                # transpiles the bundle for Node 4.4.3, → dist/bundle.js; copies
                                # bootstrap.js → dist/index.js unmodified
    package.json

.github/
  workflows/
    build-publish-cleanup.yml   # push to main: bump version, build, npm publish, cleanup old npm versions
    build-standalone-release.yaml  # builds/signs standalone/ into a .wgt via Tizen Studio, GitHub Release
    codeql.yml                  # security scanning
    i18n-check.yml              # PRs: en/de key + placeholder parity, keys used in mods/ must exist
    runtime-syntax-check.yml    # PRs: built bundles must parse on Node 4.4.3 (service) / Chrome 47 (userscript)
    claude.yml
  dependabot.yml                # security updates only; ignores majors the TV Node runtimes can't run
  assets/
    profiles.xml                 # Tizen Studio signing profile for standalone (see Known issues)

scripts/tampermonkey/         # local Chrome-based dev/test loader — see README.md
scripts/i18n-check/           # CI-only en/de translation check (run by i18n-check.yml; also runnable locally)
scripts/runtime-syntax-check/ # CI-only: compiles built bundles in old V8 (run by runtime-syntax-check.yml)
scripts/runtime-start-check/  # CI-only: starts the built standalone service on Node 4.4.3 / 12.16.3 with a
                                # faked tizen object and asks 8098 /api/status (run by runtime-syntax-check.yml)
scripts/npm-cleanup/          # local `npm unpublish` of old versions, with a 2FA code — the publish
                                # workflow attempts removal too, but npm refuses it from any token it
                                # still issues, so this is the only path that works
scripts/pc-installer/         # PC-side PS1: installs a release .wgt over SDB from the PC (Host PC IP
                                # need not be 127.0.0.1); keeps its state in installer-config.json (ignored)
scripts/dns-watch/            # PC-side PS1: watches the LAN resolvers for the DNS stalls that starve
                                # playback; writes dns-watch.log (ignored)
scripts/tv-smoke-check/       # PC-side check of a TV over Remote Access (8098): status, logs, version
                                # (window.__ttVersion), startup check (window.__ttInternals), main pages,
                                # optional playback. Keep those two globals when touching userScript.js /
                                # internalsCheck.js
```

## Configuration system (`mods/config.js`)

- Storage: `localStorage['ytaf-configuration']`, JSON-serialized.
- API: `configRead(key)`, `configWrite(key, value)`,
  `configChangeEmitter.addEventListener('configChange', cb)`.
- `configRead` auto-populates missing keys from `defaultConfig` and warns
  once per key — don't add a config key without adding its default here.
- Current default keys (check `mods/config.js` directly for the live list —
  this repo adds new ones regularly, e.g. `enableAIAskButton`, `spoofViewport`,
  `disabledSidebarContents`, `hiddenLibraryTabIds`, `launchToOnStartup`,
  clock/dimming/debug-console settings). **Do not trust a cached list of
  config keys from memory or an old doc — read the file.**

## Feature map (`mods/features/*.js`)

| File | What it does |
|---|---|
| `adblock.js` | Patches `JSON.parse` to strip ad placements/slots from YouTube's data before the app renders it. Also calls DeArrow, hqify, tile processing, library-tab hiding, watch-progress caching, and most per-page-type UI patches from the same hook. **Everything in the patch body is wrapped in try/catch with `parse.error` logging (`appendFileOnlyLog`) and always returns the original parsed object on failure** — a thrown error here previously broke `JSON.parse` for the entire page; do not remove that wrapper. |
| `tileFilters.js` | The per-tile filter registry (watched, Shorts, badges, view counts, keywords, channels, Watch Later/Liked). `adblock.js` calls `runTileFilters(items, surface, pageName)` for every shelf row, grid and continuation on both response paths; `filterDeepTiles` is the deep walk's version. **Register new per-tile filters here, not in `adblock.js`**; leave `on` out so they run on every surface. A filter that throws is logged as `tileFilter.error` and skipped. |
| `deArrow.js` | `deArrowify(items)`: DeArrow titles/thumbnails (`enableDeArrow`, `enableDeArrowThumbnails`), with its request queue. Known branding is applied while parsing from `deArrowCache.js`; the rest is fetched for the next time. |
| `hqThumbnails.js` | `hqify(items)`: higher-resolution thumbnails (`enableHqThumbnails`). |
| `tilePreviews.js` | `addPreviews(items)`: inline previews on focused tiles (`enablePreviews`). |
| `tileLongPress.js` | `addLongPress(items)`: the long-press menu on video and playlist tiles, including the Not interested / Don't recommend entries. Menu contents come from `mods/ui/longPressMenu.js`. |
| `sponsorblock.js` | SponsorBlock integration. Uses a *scheduled* `setTimeout` (`scheduleSkip()`) timed to the exact next segment boundary, adjusted for `video.playbackRate`, rather than polling — don't reintroduce a polling/`timeupdate`-based approach without a specific reason. `buildOverlay()` retries every 100ms if the slider DOM element isn't ready yet instead of giving up. |
| `standaloneUserscript.js` | Only active when `window.location.hostname === 'localhost'` (i.e. running inside standalone mode's local proxy). Redirects `fetch`/`XHR`/`sendBeacon`/img/script `src` for YouTube/Google hosts through the local CORS-bypass proxy. Has its own hostname allowlist — keep it in sync with `standalone/service/index.js`'s server-side allowlist if you touch either. |
| `viewportSpoofing.js` | Overrides `window.screen` + `matchMedia` width/height queries to report a different resolution to YouTube (`spoofViewport` config: disabled/2160p/1440p/1080p). For TVs that under-report their real decode capability. |
| `pictureInPicture.js` | PiP mode. |
| `updater.js` | Checks for and applies TizenTube updates. |
| `moreSubtitles.js` | Adds extra subtitle language options. |
| `preferredVideoQuality.js` | Applies `preferredVideoQuality`/`videoPreferredCodec` on playback start. |
| `hdr.js` | "Allow HDR" (`enableHdr`, default on; ported from upstream #784). Off: `MediaSource.isTypeSupported` answers false for HDR types and HDR video formats are dropped from `streamingData.adaptiveFormats` while an SDR video format is left. Logs `hdr.removed` / `hdr.keptNoSdr`. |
| `resumePosition.js` | `enableResumeFix` (default on; ported from upstream #781): keeps the last position per video in localStorage `ytaf-resume-positions` (from `<video>` events, filtered through `playbackProgress.js` `mainVideoId()` so ads/previews don't count; dropped near the end) and raises `watchEndpoint.startTimeSeconds` in `resolveCommand.js`, so tiles loaded before watching resume correctly. Logs `resumePosition.applied`. |
| `autoFrameRate.js` | Matches TV frame rate to video (Tizen-specific `h5vcc.tizentube.SetFrameRate` API when available). |
| `userAgentSpoofing.js` | UA string overrides. |
| `enableFeatures.js` | Force-enables YouTube features normally gated because YT treats the TV as a low-end device. |
| `hideWatched.js` | Watched-video hiding/threshold logic; also hosts playlist button injection used by `playlistContinue.js`. Logging and page detection live in `mods/utils/log.js` / `mods/utils/page.js`. |
| `playlistContinue.js` | "Continue playlist" / queued-videos behavior, built on `hideWatched.js`'s helpers. |
| `libraryTabHider.js` | Hides library tabs per `hiddenLibraryTabIds`. |
| `specialPlaylistHider.js` | Hides Watch Later / Liked Videos shelves/tiles per `hiddenSpecialPlaylist*` config. |
| `shorts.js` | Shorts-related behavior (`enableShorts`). |
| `videoQueuing.js` | Manual video queue feature. |
| `playlistBatchCollect.js` | Batch-collects playlist items (`enablePlaylistBatchCollect`). |
| `logServer.js` | Standalone only: sends page log lines to the service for the remote access page (`remoteAccess.js`), only while that page is open (`isRelayActive()` = `window.__ttRemoteViewer`). Proxy path: queued `POST /tizentube/log`; CDP path: `window.__ttLogQueue`, drained by `injector.js`'s poll. The service's `relayLog` only feeds the remote access buffer; syslog is sent separately. The PC log receiver (`scripts/log-receiver`, TCP 3030, `logServerEnabled`/`Host`/`Port`, the RED-key host/port fields) and the TizenBrew `127.0.0.1:8081` relay were removed once remote access replaced them; `tt-log-receiver.json` keeps its name but now only stores the syslog target. |
| `remoteAccess.js` | Standalone only (`enableRemoteAccess`, off by default and kept across restarts; `enableRemoteEval`, reset to off on every page load and switched off by the service 2 h after it was turned on — the page follows the service's answer). Tells the service what the settings say — CDP path: `window.__ttRemoteAccess`, drained by `injector.js`'s log poll, which writes the answer back to `window.__ttRemoteInfo`; proxy path: `POST /tizentube/remoteAccess`. The service (`standalone/service/remoteAccess.js`) serves a page on TCP 8098 with an 8-digit PIN (`crypto.randomBytes`) kept in `tt-remote-access.json` (bookmarks keep working; *New PIN* replaces it; eval is never written there). `GET /?pin=` swaps the PIN for an HttpOnly SameSite=Strict session cookie and redirects; the API takes the cookie or `X-TT-Pin` (smoke-check), never `?pin`. Only a given wrong PIN counts: 10 per IP → 10 min lockout, 30 in an hour from anywhere → `locked` (kept in the file) until *New PIN*. Host must be a TV LAN IP:8098, a present Origin must match it, `/api/eval` needs `Content-Type: application/json`. On 8099, `/tizentube/*` requires Host `localhost`/`127.0.0.1:8099` and refuses http(s) Origins other than that (index.html's file origin passes); `/tizentube/remoteAccess` gets no CORS at all. Its log buffer is fed by `relayLog`, so it holds every service line plus page lines. Page lines are sent while the remote page is open (`window.__ttRemoteViewer`: pushed by the injector poll on change, polled via `GET /tizentube/remoteAccess` on the proxy path; true while `/api/logs` was asked within 10 s), independent of syslog — `logServer.js` `isRelayActive()`. JS eval runs via `injector.evaluateInPage` (CDP path only; promises are awaited by polling, 30 s). Ports for firewalls are in README "Network ports". |
| `homeBarPreview.js` | Standalone only: builds TizenTube's row on the TV home bar (Smart Hub Preview, TVs up to 2021) from the latest unfinished history entry, the latest playlists and the subscriptions page, via the InnerTube client; hands it to the service (POST on the proxy path, `window.__ttHomeBarPreview` drained by the injector's CDP poll otherwise). `openLaunchAction()` opens what a tile asked for (`window.__ttLaunchAction`, set by the injector from index.html's `ttLaunch`). |
| `premiumShelfHider.js` | `hidePremiumShelves` (default off): removes YouTube Premium upsell shelves ("Mit YouTube Premium noch mehr …-Content ansehen") from `processShelves`, so both response paths are covered. They are ordinary `shelfRenderer`s with video tiles; matched on the header `avatarLockupRenderer` title containing "YouTube Premium", or "premium" plus a `YPC` badge style. Logs `premiumShelf.removed` with the title. Not `statementBannerRenderer`, which is a different Home entry. |
| `pageAlertLog.js` | Logs (never removes) `alertWithActionsRenderer` entries among a page's rows, called from `processShelves`: the whole renderer as `pageAlert.seen` (verbatim, category 'other'), once per distinct content per session. Added after the 5.5 TV showed a "device too old for YouTube" banner on Home (2026-12-02) whose text the old diagnostic did not record. |
| `homeShelfLog.js` | Logs (never removes) every row on Home as `homeShelf.seen` (verbatim, category 'other'), once per distinct row per session: title, renderer type, header, browse ids, tile kinds, three sample tiles. A row that comes again gets a short `homeShelf.repeat` with its title and `times`. Called first in `processShelves`, before the filters, so hidden rows are listed too. For deciding which rows get a hide option. |
| `homeRowHider.js` | `hiddenHomeRows` (array of `HOME_ROWS` ids, default empty; Settings > Hide Home Rows): removes the picked rows from Home in `processShelves`. Matched on the full de/en title (nothing else tells them apart); `musicVideos` ("Music Rows") also takes every row with the `YOUTUBE_MUSIC_FILLED` header icon, e.g. "Popmusik", on purpose. Headerless video rows below a hidden row go with it ("Weitere Empfehlungen" is a grid of such rows). So that no response ends up without rows (Home could stop loading), `fillEmptyHomeResponse` holds back up to two finished ordinary rows and puts one in where a response would be empty; only while none is held yet (first response after app start) is the last hidden row left instead. Logs `homeRow.removed` (with `kept`), `homeRow.held`, `homeRow.filled`. |
| `pageAlertHider.js` | `hidePageAlerts` (default on): removes those `alertWithActionsRenderer` rows ("Dieses Gerät unterstützt YouTube nicht mehr vollständig" on the 5.5 TV) from `processShelves`, right after `logPageAlerts`, so `pageAlert.seen` still records them. Matched on the key, not the translated text. Logs `pageAlert.removed`. |
| `subscriptionChannelFilter.js` | Channels hidden only on the Subscriptions page (and the subscriptions part of the home bar row), picked in `mods/ui/subscriptionChannelsSettings.js` from the channel list (browse `FEchannels`) plus the uploaders of feed videos. The picker fetches those pages with `fetchBrowseRaw` (playlistBatchCollect.js: captured context/headers, unpatched parse), because through the InnerTube client the parse hook strips watched videos and hidden channels first and the list came out empty; hidden channels are listed first. Feed tiles carry no channel id and often show an artist or "X und 2 weitere", so each video's uploader is looked up once via oEmbed (`author_name`) and cached in localStorage `ytaf-video-uploaders`; applied through `channelHider.js`'s `filterHiddenChannels` when the page is `subscriptions`. |
| `subscriptionAgeSort.js` | Called from `consolidateShelves` (hideWatched.js) on Subscriptions: sorts the pooled videos newest first by the age line on the tile ("vor 22 Stunden", "3 days ago"; de/en only), because the first row ("Relevanteste") is sorted by relevance and would otherwise fill the top rows out of order. Tiles without a readable age take their predecessor's age; stable sort. Across continuation batches: videos older than the oldest tile in the response's normal (feed) rows are held in the carryover and sorted again with the next response (at least one row is always built); the last response shows everything. Logs `consolidate.sortByAge` (with `frontier`, `held`). |
| `aiChannelFilter.js` | `enableAiChannelFilter` (default off; idea from upstream #826): hides videos of channels on the AiSList blocklist on pages `home`, `search` and `watch`. Suggestion tiles carry the handle (`canonicalBaseUrl`) and go while parsing; Home and Search tiles do not, so `utils/uploaderLookup.js` asks oEmbed (3 at a time, at most 150 queued, queue dropped on the watch page) and the answer is kept in localStorage `ytaf-ai-channels`; the video is hidden from the next response on, and a tile found out late gets `general.aiMarker` in its title. Skips playlist entries; not registered on `deep`, which reaches the user's queue on watch pages. `allowedAiChannels` holds handles shown anyway (menu: `mods/ui/aiChannelsSettings.js`). `aiChannelList.js` downloads the list (daily, kept in Cache Storage) and groups it by first two letters instead of a Set. The list is CC BY-NC 4.0: never bundle it, keep the credit. Logs `aiChannel.list`, `.removed`, `.lookups`, `.list.failed`. |
| `internalsCheck.js` | Startup check (`enableInternalsCheck`, default on): once `resolveCommand` exists plus 10s, looks up every icon name TizenTube uses (its own `ICONS` list) in the app's icon registry (the big string-valued `Map` on `_yttv`) and the internals other modules find by string (`resolveCommand`, InnerTube `mappings`, `_yttv` `JSON.parse`, `ENABLE_PREVIEWS_WITH_SOUND`, `this.actionName`); once the first video plays (not when the `<video>` element appears, which YouTube TV has from start), the player container `customUI.js` patches and its button groups. Shows one toast per phase listing missing names, silent otherwise; logs under `internals.`. The result per phase is also kept in `window.__ttInternals` (`{ disabled: true }` when off) for `scripts/tv-smoke-check`. **Add new icon names to `ICONS` when you use them**, or they go unchecked. |
| `injectorAlive.js` | CDP path only: `checkInjector()` waits for a fresh `window.__ttInjectorSeenAt` stamp (set by `injector.js`'s log poll every 2 s) and answers alive/gone/unknown. `resumeAfterSuspend.js` skips its wake reload when the injector is gone (a reload would bring back YouTube without the mod) and asks the user to reopen TizenTube. 'unknown' (proxy path, or a service older than the stamp) keeps the old behaviour. When the injected session's CDP connection drops, `injector.js` `reattach()` reconnects to the same debug port every 3 s (no relaunch), skips contexts that already carry the mod (`window.__ttStandalone`), and injects new ones; the page waits up to 15 s for that before giving up. Also logs once whether the page can use `tizen.application` (`standalone.pageApis`). If the injector is still gone, `requestServiceRestart()` starts the service with app-control data `ttReattach` (only possible where the page has `tizen.application`); `standalone/service/index.js` `onRequest` then calls `injector.reattachSaved()`, which reconnects to the debug port saved in `tt-debug-port.json` at each debug launch. The reopen toast is the last fallback. |
| `dnsNotice.js` | Standalone only: while a video makes no progress (watch page, `readyState` < 3, `currentTime` still for 8 s) and the service reports DNS failing, shows a toast saying why (repeats every 60 s), and one when DNS is back. State: `window.__ttDnsState` (injector poll) or `GET /tizentube/dnsState` (proxy path), from `watchDns` in `standalone/service/index.js`. That watch asks getaddrinfo itself (`dns.lookup.__ttSystemLookup`, unpatched; at most 2 out at once), and on failure asks each DNS server directly (`dnsFallback.js` `probeServers`) to log cause `tv` (servers answer, TV resolver stuck, reisxd/TizenTube#702) or `servers` (none answers). Checks every 60 s, every 15 s while failing. `dnsFallback.js` hedges every lookup now; it used to stop after 3 quick answers, which left it off when the 6.5 TV's resolver stopped mid-session (2026-12-09). Logs `dnsNotice.shown` / `dnsNotice.recovered`. |
| `missedFirstResponse.js` | After a wake reload (which skips the startup Home refetch on purpose), the page's own first response can be parsed before the mod is in place, leaving it unfiltered. The parse hook notes which pages its responses named (`noteResponsePage`); `ui.js` calls `refreshIfFirstResponseMissed` at startup, which refreshes the page in place after 3 s if it never saw its own response. Only for pages a response names (subscriptions, channel, history, library, playlists, playlist); Home cannot be checked. Logs `reload.firstResponseSeen` / `reload.firstResponseMissed`. |
| `stopTimer.js` | Settings > Playback > Stop Timer (`SHOW_STOP_TIMER`; idea from upstream #803, without its per-tile scan). Picker and end screen are own elements on `<body>` with keys taken on `window` in capture. The end time is an absolute time in localStorage `ytaf-stop-timer` so it survives wake reloads; noticed more than 60 s late it is dropped. While the end screen is open every `play` is paused again. `stopTimerMinutes` keeps the last duration. Logs `stopTimer.*`. |
| `recentSearches.js` | `enableRecentSearches` (default on; ported from upstream #782): keeps the last 20 queries taken from `/youtubei/v1/search` request bodies (XHR and fetch) in localStorage `ytaf-recent-searches`; Settings > Navigation > Recent Searches runs one again via `searchEndpoint`. No colour key (yellow = debug console, blue = speed). |
| `visualConsole.js` | On-screen debug console (`enableDebugConsole`) — shows version via `../../package.json`, executes commands via `resolveCommand`. |

## UI map (`mods/ui/*.js`)

`settings.js` is the main settings menu tree — every entry is
`{ name: t('...'), icon: 'ICON_NAME', ... }`. **Icon names must already be
used elsewhere in `settings.js` (verified with a grep) before you use them
— YouTube TV's icon set is closed and many plausible Material icon names
(e.g. `THUMB_UP`) silently render no icon at all if they don't exist in the
app.** Don't guess an icon name; check first.

Other files: `ui.js` (top-level UI patches), `ytUI.js` (toast/button
helpers shared across features), `theme.js` (color customization),
`speedUI.js`, `chapters.js`, `customUI.js` (player transport-controls
button filtering — e.g. `enableAIAskButton`/`enableSuperThanksButton`),
`customGuideAction.js`, `customCommandExecution.js`, `customYTSettings.js`,
`disableWhosWatching.js`, `clock.js`.

## Translations (`mods/translations/resources/*.json`)

27 language files. **`en.json` and `de.json` are the only two kept fully in
sync with every new feature** — when you add a user-facing string, update
both. Other languages are community-contributed snapshots; don't assume
they have a given nested block (e.g. the `nav.*` sidebar-icon-name block
under `uiSettings.options` only exists in `en`/`de` — other languages
correctly fall back to English for it via i18next, which is fine).
`i18nResources.js` registers every file in `resources/` — a new language
file needs a matching import/registration there too.

## Standalone mode (`standalone/`)

A fully separate installable Tizen app (own `config.xml`, own Tizen app
identity `krx3dTtSt1.TizenTubeStandalone` / package `krx3dTtSt1` — chosen
deliberately distinct from upstream's `xvvl3S1TT1`, which several other
forks reuse unchanged, causing them to collide with each other's installs
on the same device).

On launch (`standalone/index.html`) it asks its own local service
(`standalone/service/index.js`, an Express app on `localhost:8099`)
whether Tizen debugging (SDB) is reachable:

- **If yes:** uses `standalone/service/injector.js` — the *same* CDP
  technique TizenBrew itself uses (hook `Runtime.executionContextCreated`,
  evaluate the userscript before the page's own scripts run, then
  navigate). The standalone app exits once the injected session takes over.
  The debug daemon (SDB) serves one client at a time, so `injector.js`
  releases it on every exit path through `closeAdbClient()` (CLSE, `end()`,
  forced close after 500 ms; port of upstream #799), never a bare `end()`.
  An error on that socket after the port was read must not count as a failed
  launch: a retry relaunches the app over the running one.
- **If no:** falls back to navigating its own webview to
  `http://localhost:8099/tv`. The local Express proxy fetches the real
  `youtube.com/tv`, rewrites resource URLs so everything routes back
  through `localhost:8099` (avoiding CORS), and injects the userscript
  `<script>` tag right after `<body>` opens (must run before YouTube's own
  scripts, since the ad blocker's `JSON.parse` patch needs to be active
  before YouTube parses its initial player data). This proxy also
  enforces a hostname allowlist before forwarding any `/cors-bypass/`
  request — never remove that; it's what stops the proxy being an open
  relay to arbitrary hosts.

Both paths fetch the userscript live from
`https://cdn.jsdelivr.net/npm/@krx3d/tizentube2/dist/userScript.js` (with
an `unpkg.com` fallback) — **never hardcode `@foxreis/tizentube`** (that's
upstream's package; several forks that copy-paste from upstream get this
wrong and end up running unmodified upstream code inside "their" fork).

The CDP path also keeps the last pinned release on the TV
(`tt-userscript.js`, index.js `writeUserScriptCache`) and injects it when
the CDN takes longer than 2 s (`KEPT_AFTER_MS`). The service refreshes that
copy in the background (`refreshKeptUserScript`: 2 min after start, then
hourly; one registry request, bundle downloaded only on a new version), so a
release published since the last launch runs on the next one even on the
slow 5.5 TV.

`standalone/service/`'s own source files (`index.js`, `injector.js`,
`build-service.js`, `package.json`) are **not** the
same thing as top-level `service/` (the DIAL service) — the standalone
build step builds top-level `service/` first because
`standalone/service/index.js` wraps and `require()`s its output
(`dist/service.js`).

## CI / build (`.github/workflows/`)

- **`build-publish-cleanup.yml`** — on push to `main`: bumps
  `package.json`'s version (+10 patch, rolling over to minor at 1000),
  builds `mods/` and `service/`, commits the bump + built `dist/*` files
  back to `main` with `[skip ci]`, then publishes to npm and removes old
  npm versions. This is why `dist/userScript.js` is partially committed
  despite being build output — CI keeps it in sync, don't hand-edit it.
- **`build-standalone-release.yaml`** — triggered automatically via
  `workflow_run` right after the above finishes successfully (so
  standalone's version always matches the just-published userscript
  version — it reads `package.json` and writes the same number into
  `standalone/config.xml` before packaging), or by a `v*.*.*` tag push, or
  manually. Builds `mods/`, `service/`, and `standalone/service/`, then
  signs `standalone/` into a `.wgt` using **Tizen Studio's own CLI**
  (`tizen build-web` + `tizen package`, via `.github/assets/profiles.xml`).
  Signing works since 2026-08-02; see "Known issues" for the `-legacy`
  and one-cert-per-app lessons.
- **`i18n-check.yml`** — on PRs touching `mods/`: runs
  `scripts/i18n-check/check-i18n.cjs`, which fails on en/de key or placeholder
  mismatches and on `t('key')` calls whose key is in neither file. Only en and
  de are checked. Locally: `node scripts/i18n-check/check-i18n.cjs --en
  mods/translations/resources/en.json --de mods/translations/resources/de.json --src mods`
- **`runtime-syntax-check.yml`** — on PRs touching `mods/`, `service/` or
  `standalone/service/`: builds all three bundles, then compiles (never runs)
  them with `scripts/runtime-syntax-check/check-syntax.js` under old Node
  binaries from nodejs.org: Node 4.4.3 for `dist/service.js` and
  `standalone/service/dist/*` (Tizen 5.5's service runtime), Node 5.12 with
  `--harmony_rest_parameters` (≈ Chrome 47's V8) for `dist/userScript.js`.
  `--nolazy` so errors inside function bodies count too. Then it starts the
  standalone service bundle on Node 4.4.3 and 12.16.3
  (`scripts/runtime-start-check/start-service.js`: fake install path under
  `/opt/usr/apps/krx3dTtSt1/`, stubbed `tizen.application`/`systeminfo`,
  remote access pre-enabled with a fixed PIN), asks `/api/status` on 8098 and
  fails on a load error or an ERROR log line naming a JS error — this is what
  catches a missing runtime API such as `Buffer.from` on 4.4.3. Only startup
  code runs; a missing API in a later path is still not caught. When the
  service calls a new `tizen.*` API at startup, add it to the stub there. A failure prints the line, column and a
  snippet of the bundle; fix it in the Babel config or the dependency, not by
  editing `dist/`.
- **`codeql.yml`** — security scanning on PRs; check its findings before
  merging anything touching `standalone/service/` (the proxy) or auth-ish
  code — false positives happen (e.g. SSRF flags on the proxy's
  intentional catch-all forwarding) but real findings do too (an actual
  open-proxy gap was found and fixed this way once).

Local verification without waiting on CI:
```
cd mods && npm ci && npx rollup -c        # builds ../dist/userScript.js
cd service && npm ci && npx rollup -c     # builds ../dist/service.js
cd standalone/service && npm install && npm run build   # builds dist/index.js
```
Revert `dist/*` afterward if you're not intentionally changing it —
CI owns that file's committed state.

## Known issues

What is still open (as of 2026-11-19):

- **Proxy path: YouTube can stop playback.** With Host PC IP set to
  anything other than `127.0.0.1`, standalone uses the local proxy, and
  YouTube can answer the proxied traffic with a verification QR code that
  stops video playback. Not fixable on our side; upstream added the CDP
  injector to avoid it. Details in
  [`docs/standalone-history.md`](docs/standalone-history.md).
- **Host PC IP must stay `127.0.0.1`** for the CDP path and for
  TizenBrew/TizenBrewInstaller, so `sdb` from a PC cannot connect to the
  TVs.
- **Debug launch with no answer (6.5, 2026-12-03).** After an update over a
  debug session still running from standby, `shell:0 debug` went unanswered
  on every try, through reinstall and reboot; opening TizenBrew Installer
  cleared it. `injector.js` now sends `shell:0 kill <appId>` before the next
  launch after a silent one (`_debugShellSilent`). Untested on a stuck TV:
  look for `shell:0 kill raw response` in the log next time.
- **newDocProbe test (2026-12-19), logging only.** `injector.js` now calls
  `Page.enable` and registers a tiny script with
  `Page.addScriptToEvaluateOnNewDocument` (first launch before navigating, and
  in `reattach()`), then logs `newDocProbe.pageEnabled` / `.registered` /
  `.failed` and, per page context, `newDocProbe.seen` (`beforeInject` /
  `afterInject`, `ageMs`). Purpose: find out whether the mod itself could be
  registered that way, so it is in place before YouTube's first response
  after a wake reload and `missedFirstResponse.js` is no longer needed. The
  method exists in M63 (5.5 TV) and M85 (6.5) and runs only while the Page
  domain is enabled; `setBypassCSP` does not exist in M63, which is why the
  5.5 TV refuses it. Read the result in `/logs/syslog-SMART-TV-LINUX-Tizen-*.log`
  and `syslog-TizenTube.log`, then either build the real change or remove the
  probe.
- **Q-Symphony 5.1 audio** is a deferred feature, see the end of this
  section.

Earlier problems are written up in
[`docs/standalone-history.md`](docs/standalone-history.md): the `.wgt`
install failure (resolved 2026-08-02) and the 5.5 hang / 6.5 crash-loop
(not reproducing since 2026-10-03, cause never isolated). Do not reopen them
without a new on-device log.

Standalone mode is the path in daily use on **both** TVs (Tizen 5.5 and
6.5); the TizenBrew-injected path is not used any more. Treat changes under
`standalone/` as changes to live code, with the same care as `mods/`.

Lessons from that history that still apply:

- **Signing:** `openssl pkcs12` needs `-legacy` on *both* calls in the
  release workflow (decrypt to PEM and re-encrypt for export), and each app
  needs its own fresh author certificate. A `.p12` reused from another app
  signed without error but would not install.
- **GitHub Re-run failed jobs** uses the workflow file from the run's
  original commit. To test a workflow fix, use **Run workflow** or a new tag.
- **Proxy path vs. CDP path:** the proxy connects reliably, but YouTube can
  stop playback with a verification QR code (upstream reisxd/TizenTube#561).
  Upstream added the CDP injector instead of fixing that; prefer hardening
  the CDP path.
- **Tizen 5.5 service runtime (Node 4.4.3):** a parse error in the service
  bundle cannot report itself, which is why `bootstrap.js` exists (see
  "Repo layout"). Forcing strict mode in the bundle turned a sloppy-mode bug
  in `adbhost` into a crash, now patched in `build-service.js`.
- **`launchAppControl`** can fail once right after a TV reboot;
  `standalone/index.html` retries it after 1 s.

**Deferred feature: Q-Symphony 5.1 audio.** `pilvepank/TizenTube`'s fork
(compare: `reisxd/TizenTube...pilvepank:TizenTube:main`) has a well-built
feature that rewrites the standalone proxy's outgoing HTTP User-Agent to a
Cobalt 20+ living-room-client string, which unlocks YouTube's multichannel
audio streams (E-AC-3/AC-3/AAC 5.1 — itags 328/380/258/327) that it
otherwise only ever serves stereo to Tizen's web engine. It's standalone-
mode-only structurally: the injected-userscript path can only override
`navigator.userAgent` (what JS reads), not the actual HTTP header YouTube's
server keys off — only the proxy can rewrite that. Needs a
`mods/features/surroundAudio.js` codec-support module (`MediaSource.
isTypeSupported`/`canPlayType` for AC-3/E-AC-3/AC-4, careful never to claim
a codec the platform doesn't actually support), a settings toggle with 3
UA profiles, and a diagnostics panel (~600 lines total). Not yet ported —
deferred. Of its two reasons the first is now gone: standalone mode runs and
is in daily use, so it can be
tested. Still open is that the user's hardware is an unconfirmed fit (has
a Samsung soundbar, not confirmed Q-Symphony-compatible). Ask before
implementing if this comes back up.

## Hard-won lessons (read before touching `mods/features/adblock.js`)

These cost real debugging time and are not obvious from the code. They are
recorded here rather than in any one contributor's notes so a fork inherits
them.

### There are two response-handling paths, and they are not shared code

YouTube delivers responses in two shapes, and `adblock.js` has a separate
handler for each:

- **array-root** → `processResponsePayload(payload, detectedPage)`
- **object-root** → the branch inside the patched `JSON.parse`

A filter added to one path and not the other works on some surfaces and
silently does nothing on others. This has bitten repeatedly: the array-root
grid handler was missing `filterShortsFromItems` and
`filterMembersOnlyFromItems`; `noteContinuationBatch` had to be hooked at
*both* continuation sites; `hideRelatedVideos` is called from both watch-next
sites.

Per-tile filters are therefore registered once, in
`mods/features/tileFilters.js`, and both paths run that list. Add a new one
there. It only reaches places where a handler calls `runTileFilters`: tab pages
(`tvSecondaryNavRenderer`) still have no array-root handler, and the watch
branch handles only its own response shapes. The playlist "keep one helper"
rule stays outside, in `filterContinuationItems`.

When adding anything else, such as a per-shelf filter, put the logic in its own
module and call it from both sites — `mods/features/sidebarChannelButton.js` is the shape
to copy — rather than duplicating the body. Grep for the sibling call site
before assuming one hook is enough.

### `JSON.parse` is wrapped by several modules, and order matters

`playlistContinue.js`, `playlistBatchCollect.js`, `adblock.js` and
`customGuideAction.js` each wrap `JSON.parse`, in that order (set by the import
order in `userScript.js`). Every wrapper calls through to whatever it captured
as the original, so they compose — but an early `return` added to any of them
silently swallows every wrapper installed before it. `hdr.js` wraps it too
(no early return; only touches `streamingData`).

`captionStylePersistence.js` independently wraps `resolveCommand` alongside
`resolveCommand.js`'s own patch. Same rule applies.

### A playlist continuation response must contain at least one item

YouTube's refill loop stops dead if a continuation comes back empty — loading
never resumes, even on scroll. `hideVideo` therefore deliberately keeps one
"helper" tile per continuation batch (`__ttKeepOneForContinuation`).

This was learned the hard way: PR #678 capped helpers at one per visit and
returned `[]` for the rest, and playlist loading stalled after two batches on
device. It was reverted in #679. If you change the helper logic, test a long,
mostly-watched playlist and confirm it still loads past batch 2.

### Playlist auto-load: the TV client cannot resolve `continuationCommand`

`resolveCommand({ continuationCommand })` only logs "Unhandled command." on the
TV client and returns without throwing, and activating the `<yt-continuation>`
sentinel loaded nothing in 15 of 26 checked tries. `attemptPlaylistAutoLoad`
(adblock.js) therefore skips `continuationCommand` for the session after its
first failure and asks `requestNextPlaylistPage` (playlistBatchCollect.js) to
fetch the next pages itself with the token. Fetched data cannot be pushed into
the virtual list, so it reaches the screen through the collector's endings
(full-list cache + one `SOFT_RELOAD_PAGE`, or injection into the next native
continuation); the sentinel is only the last fallback.

### Tizen 5.0 has no usable Polymer element APIs

`yt-virtual-list` positions its rows by transform from its own data model, and
the Polymer APIs you would reach for to force a re-render are `undefined` on
Tizen 5.0. Every DOM-level attempt to collapse the blank slot left behind by a
removed helper tile failed for this reason — rows are recycled and carry their
previous inline styles, and helper tiles carry no video-id attribute to target
(the id exists only inside a thumbnail's `background-image` URL).

Blank helper slots are an accepted limitation. Don't re-litigate it at the DOM
layer without new evidence.

### Verifying that a change actually reached the bundle

`dist/userScript.js` is minified and Babel-transpiled: identifier names are
mangled, string literals survive. Grep for a distinctive **string literal**,
never a function name, and use `grep -a` — the bundle is detected as binary.

## Conventions this repo has established (follow these)

- New app identities (Tizen `package`/app id) must be unique, not reused
  from upstream or another project — collisions cause cross-app "wrong
  version shown" bugs and install conflicts (this has actually happened —
  see standalone's `krx3dTtSt1` choice above).
- Never hardcode another fork's npm package name or GitHub repo as a
  fallback/CDN source — always this fork's own (`@krx3d/tizentube2`,
  `KrX3D/TizenTube`).
- New features go in their own file under `mods/features/`, not inline in
  an existing file like `adblock.js`.
- Verify icon names against existing `settings.js` usage before adding a
  new settings entry.
- Add new user-facing strings to **both** `en.json` and `de.json`, minimum.
- Don't add error handling for scenarios that can't happen; do keep the
  defensive try/catch patterns already established in `adblock.js`'s
  `JSON.parse` patch and `sponsorblock.js`'s scheduled-skip handler — both
  exist because an uncaught error there previously broke playback/parsing
  page-wide, not out of general caution.
- In `standalone/service/` (bundled by `ncc`, no `node_modules` deployed
  on-device — everything must end up inlined into the single
  `dist/index.js`): every `require(...)` call must keep a literal string
  argument, never a variable. `require(path)` with `path` as a variable
  can't be statically analyzed/inlined by `ncc`, so it falls through to
  real Node module resolution at runtime and fails with "Cannot find
  module" — this actually broke every launch on Tizen 6.5 once already
  (a `safeRequire(name, path)` diagnostic helper introduced this exact
  mistake). If you need a per-dependency try/catch wrapper for
  diagnostics, wrap each literal `require('x')` call individually rather
  than passing the module name through a shared helper function.
- Never run the build by hand and commit the generated output (`dist/*`,
  `standalone/service/dist/*`) alongside a source change. CI rebuilds and
  commits it on version bump; doing it manually produces merge conflicts on
  generated files for everyone branching off `main`. Build locally to check a
  change compiles, then `git checkout -- dist/` before committing.
- Work on a branch and open a PR; don't push to `main`. Don't push further
  commits onto a branch whose PR is already merged — the commits end up
  orphaned. Check merge state before pushing to an existing branch.
- When porting an upstream commit, read it rather than applying it: upstream
  code has shipped with operator-precedence bugs, dead branches behind early
  returns, and renames that would reset this fork's stored settings. Fix them
  in the port and say so in the PR.

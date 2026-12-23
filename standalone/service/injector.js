// The TizenBrew-way of TizenTube. Uses CDP and SDB to inject the userscript.

const adbhost = require('adbhost');
const CDP = require('chrome-remote-interface');
const fetch = require('node-fetch');


var isConnecting = false;
const isTizen3 = tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version').startsWith('3.0');
const standaloneVersion = tizen.application.getAppInfo().version;

// Confirmed on-device: TizenBrew — a completely separate app/service, not
// sharing any code path with this one — hits the exact same "closes itself,
// needs several relaunches before it works" pattern. That rules out
// anything specific to this app's own code as the sole cause; it points at
// something systemic in how the SDB debug daemon / Cobalt's CDP session
// handling behaves across successive debug-session requests. TizenBrew's
// own debugger.js retries internally (up to 15 attempts) without the user
// needing to do anything — the difference is index.html here calls
// tizen.application.getCurrentApplication().exit() immediately after
// *triggering* the debugger, with no confirmation it actually succeeded; if
// that attempt then fails, there's nothing left alive to retry from, so the
// user has to manually relaunch the whole app every time (what they were
// doing by reopening ~5 times). This makes the service retry automatically
// instead, the way TizenBrew does.
let _activeSessionId = 0;
// How long a launch waits for the CDN before injecting the kept copy instead.
const KEPT_AFTER_MS = 2000;
const MAX_RETRY_ATTEMPTS = 10;
const RETRY_DELAY_MS = 750;

// A silent `shell:0 debug` used to trigger up to eight fast retries here, on
// the reasoning that silence means "the app is still shutting down" and is
// cheap to retry. That reasoning missed what a retry actually costs: every
// `shell:0 debug` LAUNCHES THE APP in debug mode, stealing the foreground and
// restarting index.html. Eight of them inside about seven seconds thrashed the
// app hard enough to leave it on a black screen, on both 6.5 and 5.5, where
// the previous release was fine.
//
// Silence is therefore handled by the ordinary session machinery again: the
// 20s safety net notices, retryOrGiveUp counts it as one attempt, and the app
// is relaunched once per attempt rather than eight times.
//
// When an attempt ended with no answer at all to `shell:0 debug`, the next one
// first asks the TV to stop the app (`shell:0 kill <appId>`), then launches it.
// Seen on the 6.5 TV (Dec 3): after the TV woke with an old debug session still
// running and the app was updated over it, every `shell:0 debug` went
// unanswered, across reinstall and reboot. Opening another app (TizenBrew
// Installer, whose service never touches sdb unless it installs) cleared it,
// which points at a stuck app instance rather than at sdb itself. Same app id
// as the debug launch, so the services of this package are not touched.
// Untested on a stuck TV; the raw answer is logged to find out whether it helps.
let _debugShellSilent = false;
const KILL_ANSWER_WAIT_MS = 3000;

// 'CLSE' as adbhost's packets carry it. A number, because Buffer.from(string)
// does not work on the Node 4.4.3 that Tizen 5.5 runs services on.
const ADB_CLSE = 0x45534c43;
const ADB_FORCE_CLOSE_MS = 500;
// How long to wait for the rest of a port number that ends the reply so far.
const PORT_SETTLE_MS = 200;

// Releases the TV's debug daemon (SDB). It serves one client at a time, so a
// session left half open locks out every other one (TizenBrew Installer, a
// second launch). adbhost never closes its shell streams, and end() alone
// leaves the socket open until the daemon closes its side.
// Port of reisxd/TizenTube#799.
function closeAdbClient(client) {
    if (client._ttClosed) return;
    client._ttClosed = true;
    const socket = client._stream;
    try {
        Object.keys(client._userStreams).forEach(id => {
            const stream = client._userStreams[id];
            if (socket.writable && stream.remoteId() > 0) client._writePacket(ADB_CLSE, stream.localId(), stream.remoteId());
        });
    } catch (e) { }
    // The daemon may answer with a CLSE of its own for a stream adbhost has
    // already dropped, which adbhost would throw on. Nothing matters any more.
    client._onPacket = function () { };
    const forceClose = setTimeout(() => socket.destroy(), ADB_FORCE_CLOSE_MS);
    socket.once('close', () => clearTimeout(forceClose));
    try { socket.end(); } catch (e) { }
}

// The inspector port in the daemon's answer to shell:0 debug, or 0. `complete`
// is false while the number is the last thing received: more digits may follow.
function parseDebugPort(reply) {
    const match = /(?:port|debug[^:]*)\s*:\s*(\d{1,5})(?!\d)/i.exec(reply);
    const port = match ? Number(match[1]) : 0;
    if (port < 1 || port > 65535) return { port: 0, complete: false };
    return { port: port, complete: match.index + match[0].length < reply.length };
}

// On this path the page is real https://youtube.com, so a page-initiated
// fetch to http://localhost:8099 (logServer.js's normal standalone relay) is
// cross-origin *and* HTTPS-page-to-HTTP-target — Cobalt blocks that as mixed
// content, silently. logServer.js instead queues log entries into
// window.__ttLogQueue for this path; drain it over the same CDP connection
// already open for injection (same technique TizenBrew's own service uses
// for the equivalent problem) so delivery doesn't depend on page-side
// networking at all.
// Set by index.js. Kept as a module-level hook rather than threaded through
// startDebugger's argument list, so adding syslog does not change the
// signature of the injection path — that path is fragile enough already.
let _relaySyslog = null;
function setSyslogRelay(fn) { _relaySyslog = typeof fn === 'function' ? fn : null; }

// Settings transfer on this path: the page is real https://youtube.com and
// cannot fetch anything http://, so it leaves requests in window.
// __ttRequestQueue and this carries them to the local service and writes the
// answer back. Only this project's own service is ever called, and only
// its settings routes — the path is checked here rather than trusted, because it
// arrives from the page.
const BRIDGE_ORIGIN = 'http://localhost:8085';
const BRIDGE_ALLOWED = new RegExp('^/tizentube/settings(/(share|stop|peers|peer|hello))?([?][^#]*)?$');

function serveBridgeRequest(client, request) {
    const id = request && typeof request.id === 'string' ? request.id : null;
    if (!id) return;

    const answer = (result) => {
        client.Runtime.evaluate({
            // The whole result goes through JSON.stringify, so nothing from a
            // peer can break out of the literal and become code in the page.
            expression: '(function(){ window.__ttRequestResults = window.__ttRequestResults || {}; window.__ttRequestResults['
                + JSON.stringify(id) + '] = ' + JSON.stringify(result) + '; })()',
            returnByValue: true
        }).catch(() => { });
    };

    const path = request && typeof request.path === 'string' ? request.path : '';
    if (!BRIDGE_ALLOWED.test(path)) return answer({ error: 'path not allowed' });

    const options = request.body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request.body), timeout: 10000 }
        : { method: 'GET', timeout: 10000 };

    fetch(BRIDGE_ORIGIN + path, options)
        .then((res) => res.json().then((body) => answer({ body })))
        .catch((err) => answer({ error: String((err && err.message) || err) }));
}

// The TV home bar row (mods/features/homeBarPreview.js) and the tile a launch
// came from. Set by index.js, which owns the file and the pending action.
let _homeBarHooks = null;
function setHomeBarHooks(hooks) { _homeBarHooks = hooks && typeof hooks === 'object' ? hooks : null; }

// The page's CDP session while it is up, for remote access (remoteAccess.js):
// running code from a notebook and handing the page its remote address.
let _pageClient = null;

// Remote access state the page asked for, and what to tell it back. Set by
// index.js; the poll below carries both directions.
let _remoteHooks = null;
function setRemoteAccessHooks(hooks) { _remoteHooks = hooks && typeof hooks === 'object' ? hooks : null; }

// The service's DNS watch, handed to the page as window.__ttDnsState on each
// poll for mods/features/dnsNotice.js. Set by index.js.
let _dnsStateHook = null;
function setDnsStateHook(fn) { _dnsStateHook = typeof fn === 'function' ? fn : null; }

const EVAL_TIMEOUT_MS = 30000;

/**
 * Runs code from the remote page in the YouTube page. Promise of
 * { value } or { error }, or null when no page session is up.
 * A returned promise is awaited by polling, since awaitPromise is not
 * something this Cobalt's CDP is known to support.
 */
function evaluateInPage(code) {
    const client = _pageClient;
    if (!client) return null;
    const id = 'e' + Date.now() + Math.floor(Math.random() * 1e6);
    const fmt = 'function(v){ if (v === undefined) return "undefined"; if (typeof v === "function") return String(v); if (v && typeof v.nodeType === "number") return String(v.outerHTML || v.nodeName).slice(0, 5000); try { var s = JSON.stringify(v, null, 2); return s === undefined ? String(v) : s; } catch (e) { return String(v); } }';
    const expression = '(function(){ var fmt = ' + fmt + '; var store = window.__ttRemoteEval || (window.__ttRemoteEval = {}); try {'
        + ' var r = (0, eval)(' + JSON.stringify(code) + ');'
        + ' if (r && typeof r.then === "function") { store[' + JSON.stringify(id) + '] = null;'
        + '  r.then(function(v){ store[' + JSON.stringify(id) + '] = { value: fmt(v) }; }, function(e){ store[' + JSON.stringify(id) + '] = { error: String(e && e.stack || e) }; });'
        + '  return JSON.stringify({ pending: true }); }'
        + ' return JSON.stringify({ value: fmt(r) });'
        + ' } catch (e) { return JSON.stringify({ error: String(e && e.stack || e) }); } })()';
    const read = (expr) => client.Runtime.evaluate({ expression: expr, returnByValue: true }).then(r => {
        if (r && r.exceptionDetails) return { error: String((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || 'exception') };
        const v = r && r.result && r.result.value;
        try { return JSON.parse(v); } catch (e) { return { value: String(v) }; }
    });
    return read(expression).then(first => {
        if (!first || !first.pending) return first;
        const started = Date.now();
        const take = '(function(){ var s = window.__ttRemoteEval || {}; var v = s[' + JSON.stringify(id) + ']; if (v) delete s[' + JSON.stringify(id) + ']; return JSON.stringify(v || { pending: true }); })()';
        return new Promise(resolve => {
            const tick = () => {
                read(take).then(r => {
                    if (r && !r.pending) return resolve(r);
                    if (Date.now() - started > EVAL_TIMEOUT_MS) return resolve({ error: 'Promise did not settle within 30 s' });
                    setTimeout(tick, 250);
                }, () => resolve({ error: 'Lost the connection to the YouTube page while waiting for the promise' }));
            };
            tick();
        });
    });
}

function pollLogQueue(client, relayLog) {
    if (typeof relayLog !== 'function') return;
    _pageClient = client;
    client.on('disconnect', () => { if (_pageClient === client) _pageClient = null; });

    // The interval below has no lifecycle tied to the CDP connection it
    // depends on. Confirmed on-device: once that connection closes (page
    // navigation, app exit, etc.), every subsequent tick threw an unhandled
    // "WebSocket.send... not opened" rejection on the exact same
    // Chrome.send/enqueueCommand path the real userscript-injection
    // evaluate() call uses — noisy at best, and plausibly contributing
    // instability right when injection is trying to happen. Stop on
    // disconnect, and as a defensive fallback in case that event doesn't
    // fire reliably, also stop after a few consecutive failures.
    // Runs in-page, on the same thread as YouTube's own rendering/JS —
    // confirmed on-device: with only the visual console on (no remote
    // relay), logging is fast with no hangs; with remote relay on, page
    // navigation (e.g. Settings -> Library) hangs. The difference is this
    // poll: it now drains more volume than before (console.* output is
    // unified into the same queue, not just the sparser file-only stream),
    // and JSON.stringify-ing a queue of entries once a second, in-page,
    // competes for CPU right when navigation is also doing real work.
    // Lower frequency (2s) and a smaller worst-case payload (logServer.js's
    // MAX_QUEUE) both reduce that per-poll cost.
    // A syslog problem is reported by the service through logServiceEvent,
    // which only reaches the remote access page, usually closed. Push the
    // message into the page as well, so
    // the on-screen debug console shows it. Each distinct message goes once:
    // a syslog target that is down otherwise produces one per frame.
    const reportedSyslogProblems = new Set();
    const reportSyslogProblem = (message) => {
        if (reportedSyslogProblems.has(message) || reportedSyslogProblems.size >= 10) return;
        reportedSyslogProblems.add(message);
        client.Runtime.evaluate({
            // JSON.stringify, so a host or error string cannot break out of
            // the literal and become code in the page.
            expression: 'console.warn(' + JSON.stringify('[TizenTube] ' + message) + ')',
            returnByValue: true
        }).catch(() => { });
    };

    // Whether the remote access page is open. Set on every poll, inside the
    // drain below: pushing it only on change lost it whenever the page
    // reloaded (a new context starts without it), so page lines stopped
    // reaching that page until it was closed and reopened. The page sends
    // its log lines for that page only while true (mods/features/logServer.js).
    const remoteViewer = () => {
        if (!_remoteHooks || typeof _remoteHooks.viewer !== 'function') return null;
        try { return !!_remoteHooks.viewer(); } catch (e) { return false; }
    };

    const dnsState = () => {
        if (!_dnsStateHook) return '';
        try { return ' window.__ttDnsState = ' + JSON.stringify(_dnsStateHook()) + ';'; } catch (e) { return ''; }
    };

    let consecutiveFailures = 0;
    const interval = setInterval(() => {
        const viewer = remoteViewer();
        client.Runtime.evaluate({
            // Both queues are drained in the same round-trip: syslog adds no
            // extra evaluate() and so no extra in-page cost, which matters
            // because this poll already competes with YouTube's own rendering.
            // The home bar row rides along: set by homeBarPreview.js when it
            // changes, so it is null on almost every poll and costs nothing.
            expression: '(function(){ window.__ttInjectorSeenAt = Date.now();' + (viewer === null ? '' : ' window.__ttRemoteViewer = ' + viewer + ';') + dnsState() + ' var q = window.__ttLogQueue || []; window.__ttLogQueue = []; var s = window.__ttSyslogQueue || []; window.__ttSyslogQueue = []; var h = window.__ttHomeBarPreview || null; window.__ttHomeBarPreview = null; var r = window.__ttRemoteAccess || null; window.__ttRemoteAccess = null; var rq = window.__ttRequestQueue || []; window.__ttRequestQueue = []; return JSON.stringify({ logs: q, syslog: s, homeBar: h, remote: r, requests: rq }); })()',
            returnByValue: true
        }).then(result => {
            consecutiveFailures = 0;
            const value = result && result.result && result.result.value;
            if (!value) return;
            let drained;
            try { drained = JSON.parse(value); } catch (e) { return; }
            // Older injected bundles returned a bare array of log entries.
            const entries = Array.isArray(drained) ? drained : (drained.logs || []);
            for (const entry of entries) {
                relayLog(entry);
            }
            if (!Array.isArray(drained) && typeof drained.homeBar === 'string' && _homeBarHooks && typeof _homeBarHooks.store === 'function') {
                try { _homeBarHooks.store(drained.homeBar); } catch (e) { }
            }
            if (!Array.isArray(drained) && drained.remote && _remoteHooks && typeof _remoteHooks.apply === 'function') {
                let remoteInfo = null;
                try { remoteInfo = _remoteHooks.apply(drained.remote); } catch (e) { }
                if (remoteInfo) {
                    client.Runtime.evaluate({
                        expression: 'window.__ttRemoteInfo = ' + JSON.stringify(remoteInfo) + '; try { window.dispatchEvent(new Event("tt-remote-info")); } catch (e) { }',
                        returnByValue: true
                    }).catch(() => { });
                }
            }
            if (_relaySyslog) {
                for (const item of (Array.isArray(drained) ? [] : (drained.syslog || []))) {
                    _relaySyslog(item.frame, item.host, item.port, reportSyslogProblem);
                }
            }
            for (const request of (Array.isArray(drained) ? [] : (drained.requests || []))) {
                serveBridgeRequest(client, request);
            }
        }).catch(() => {
            consecutiveFailures++;
            if (consecutiveFailures >= 3) {
                clearInterval(interval);
                if (_pageClient === client) _pageClient = null;
            }
        });
    }, 2000);

    client.on('disconnect', () => clearInterval(interval));
}

// Reconnecting after an injected session's CDP connection dropped (seen after
// a night in standby): every REATTACH_DELAY_MS, up to REATTACH_MAX_TRIES in a
// row while the port does not answer, which is what a closed app looks like.
// A new launch (startDebugger bumps _activeSessionId) ends it.
const REATTACH_DELAY_MS = 3000;
const REATTACH_MAX_TRIES = 100;

// Where the running app's debug port is kept, so a service started fresh by
// the page (index.js onRequest, ttReattach) can find the app again.
let _portStore = null;
function setDebugPortStore(store) { _portStore = store && typeof store.read === 'function' ? store : null; }

/**
 * Reconnect to the app's last known debug port. Asked for by the page when it
 * wakes to find no injector: the whole service had gone, and this one was
 * just started for it. Tries for about a minute.
 */
function reattachSaved(relayLog) {
    const log = (level, message) => {
        if (typeof relayLog === 'function') relayLog({ ts: new Date().toISOString(), level, context: 'Injector', message });
    };
    let saved = null;
    try { saved = _portStore ? _portStore.read() : null; } catch (e) { }
    if (!saved || !saved.port) {
        log('WARN', 'reattach requested, but no debug port is known');
        return false;
    }
    if (_injectedSession) {
        log('INFO', 'reattach requested, but a session is already attached');
        return true;
    }
    log('INFO', 'reattach requested: reconnecting to ' + saved.host + ':' + saved.port);
    const getModFile = () => {
        const kept = _cache ? _cache.read() : null;
        if (kept) return Promise.resolve(kept.source);
        return fetch(USERSCRIPT_UNPINNED).then(res => res.text());
    };
    reattach(saved.host, saved.port, relayLog, _activeSessionId, getModFile, REATTACH_MAX_TRIES - 20);
    return true;
}

function injectionPrelude() {
    return `window.__ttStandalone = true;\nwindow.__tizenTubeStandaloneVersion = ${JSON.stringify(standaloneVersion)};\nwindow.__ttLaunchAction = null;\n`;
}

// Test only, changes nothing for the user: does the TV's CDP run a script
// registered with Page.addScriptToEvaluateOnNewDocument before the page's own
// code? If so, the mod could be registered the same way and be in place before
// YouTube's first response after a wake reload (missedFirstResponse.js).
// Chromium (M63 on the 5.5 TV, M85 on 6.5) only runs such scripts while the
// Page domain is enabled. Each step logs on its own and never throws.
const NEW_DOC_PROBE_SOURCE = 'try { if (window.top === window && !window.__ttNewDocProbe) window.__ttNewDocProbe = Date.now(); } catch (e) { }';
function registerNewDocProbe(client, log) {
    if (!client.Page || typeof client.Page.enable !== 'function') {
        log('WARN', 'newDocProbe.failed {"step":"enable","msg":"no Page domain"}');
        return Promise.resolve();
    }
    return client.Page.enable().then(() => {
        log('INFO', 'newDocProbe.pageEnabled');
        return client.Page.addScriptToEvaluateOnNewDocument({ source: NEW_DOC_PROBE_SOURCE }).then((r) => {
            log('INFO', 'newDocProbe.registered ' + JSON.stringify({ identifier: r && r.identifier }));
        }, (e) => {
            log('WARN', 'newDocProbe.failed ' + JSON.stringify({ step: 'add', msg: String(e && e.message || e) }));
        });
    }, (e) => {
        log('WARN', 'newDocProbe.failed ' + JSON.stringify({ step: 'enable', msg: String(e && e.message || e) }));
    }).catch(() => { });
}
// Reads the probe stamp in a context. `phase` is 'beforeInject' or
// 'afterInject'; ageMs is how long ago the probe ran, by the page's clock.
function readNewDocProbe(client, contextId, phase, log) {
    try {
        client.Runtime.evaluate({
            expression: 'JSON.stringify({ probe: window.__ttNewDocProbe || null, now: Date.now(), mod: window.__ttStandalone === true })',
            contextId,
            returnByValue: true,
        }).then((r) => {
            let v = {};
            try { v = JSON.parse(r && r.result && r.result.value) || {}; } catch (e) { }
            log('INFO', 'newDocProbe.seen ' + JSON.stringify({ contextId, phase, probe: v.probe || null, ageMs: v.probe ? v.now - v.probe : null, mod: !!v.mod }));
        }, (e) => {
            log('WARN', 'newDocProbe.readFailed ' + JSON.stringify({ contextId, phase, msg: String(e && e.message || e) }));
        });
    } catch (e) { }
}

function reattach(host, port, relayLog, sessionId, getModFile, tries) {
    const log = (level, message) => {
        if (typeof relayLog === 'function') relayLog({ ts: new Date().toISOString(), level, context: 'Injector', message });
    };
    if (sessionId !== _activeSessionId) return;
    if (tries >= REATTACH_MAX_TRIES) {
        log('WARN', 'CDP port ' + port + ' did not answer for ' + Math.round(REATTACH_MAX_TRIES * REATTACH_DELAY_MS / 1000) + ' s; the app is probably closed, stopped reconnecting');
        return;
    }
    const again = () => reattach(host, port, relayLog, sessionId, getModFile, tries + 1);
    setTimeout(() => {
        if (sessionId !== _activeSessionId) return;
        fetch(`http://${host}:${port}/json`).then(() => {
            if (sessionId !== _activeSessionId) return;
            const emitter = CDP({ host, port, local: true }, client => {
                if (sessionId !== _activeSessionId) {
                    try { client.close(); } catch (e) { }
                    return;
                }
                log('INFO', 'CDP reconnected to port ' + port + ' after ' + tries + ' tries');
                _injectedSession = true;
                let pollStarted = false;
                const startPoll = () => {
                    if (pollStarted) return;
                    pollStarted = true;
                    pollLogQueue(client, relayLog);
                };
                client.on('disconnect', () => {
                    if (sessionId !== _activeSessionId) return;
                    _injectedSession = false;
                    log('WARN', 'CDP connection closed again; reconnecting to port ' + port);
                    reattach(host, port, relayLog, sessionId, getModFile, 0);
                });
                // Runtime.enable reports the contexts that already exist too.
                // The page still carrying the mod must not get a second copy,
                // so each context is asked first.
                client.on('Runtime.executionContextCreated', m => {
                    // A launch since then owns the page now.
                    if (sessionId !== _activeSessionId) {
                        try { client.close(); } catch (e) { }
                        return;
                    }
                    const auxData = (m.context && m.context.auxData) || {};
                    if (auxData.isDefault === false) return;
                    const contextId = m.context.id;
                    readNewDocProbe(client, contextId, 'beforeInject', log);
                    client.Runtime.evaluate({ expression: 'window.__ttStandalone === true', contextId, returnByValue: true }).then(r => {
                        if (r && r.result && r.result.value === true) {
                            startPoll();
                            return;
                        }
                        return getModFile().then(modFile => client.Runtime.evaluate({ expression: injectionPrelude() + modFile, contextId })).then(() => {
                            log('INFO', 'Injection after reconnect succeeded for contextId=' + contextId);
                            readNewDocProbe(client, contextId, 'afterInject', log);
                            startPoll();
                        });
                    }).catch(e => log('WARN', 'Injection after reconnect failed for contextId=' + contextId + ': ' + (e && e.message || e)));
                });
                client.Runtime.enable().catch(() => { });
                registerNewDocProbe(client, log);
            });
            if (emitter && typeof emitter.on === 'function') emitter.on('error', again);
        }).catch(again);
    }, REATTACH_DELAY_MS);
}

function retryOrGiveUp(sessionId, attempt, args, relayLog, reason) {
    if (sessionId !== _activeSessionId) return; // superseded by a newer attempt, abort silently
    noteProgress();
    if (attempt >= MAX_RETRY_ATTEMPTS) {
        // Standing down rather than merely clearing isConnecting: leaving
        // canConnectToDaemon true meant the next launch began the whole
        // relaunch cycle again, which is why this never recovered on its own.
        standDown(relayLog);
        if (typeof relayLog === 'function') {
            relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `Giving up after ${MAX_RETRY_ATTEMPTS} attempts (${reason})` });
        }
        return;
    }
    if (typeof relayLog === 'function') {
        relayLog({ ts: new Date().toISOString(), level: 'INFO', context: 'Injector', message: `Retrying (attempt ${attempt + 1}/${MAX_RETRY_ATTEMPTS}) after: ${reason}` });
    }
    setTimeout(() => startDebugger(args, relayLog, sessionId, attempt + 1), RETRY_DELAY_MS);
}

// Which userscript to inject, and why it is not simply "the latest one".
//
// This fetched https://cdn.jsdelivr.net/npm/@krx3d/tizentube2/dist/userScript.js
// — the unversioned path — and that URL is only as current as jsDelivr's own
// resolution of "latest", which it caches for twelve hours (s-maxage=43200).
//
// Captured: four hours after a publish that URL was still serving the release
// before it, so every TV loaded a userscript a version behind. Diagnostics
// merged that afternoon were not running on any of them, and their absence
// read as the features being broken rather than as never having arrived.
// Two sessions went into looking for faults in code that was not on the
// device. The proxy path at least appends ?ver= to defeat the TV's own cache;
// that does nothing about this, because the staleness is in the CDN's idea of
// which version latest is.
//
// So the version is asked of the registry, which has no such cache, and the
// bundle is then fetched from a pinned path. A pinned path is immutable: once
// resolved it cannot be stale. If the registry cannot be reached the
// unversioned URL is used exactly as before, since injecting a slightly old
// userscript is far better than injecting none.
const USERSCRIPT_PKG = '@krx3d/tizentube2';
const USERSCRIPT_UNPINNED = 'https://cdn.jsdelivr.net/npm/' + USERSCRIPT_PKG + '/dist/userScript.js';
const VERSION_LOOKUP_TIMEOUT_MS = 5000;
// Re-asked at most this often. Besides each launch, the service asks once per
// KEPT_REFRESH_MS (index.js) to refresh the kept copy; nothing polls faster.
const VERSION_CACHE_MS = 600000;

let _pinnedUrl = null;
let _pinnedVersion = null;
let _pinnedAt = 0;

// Supplied by index.js, which owns the filesystem side. Absent until it is
// set, and everything below treats that as "no copy", so the order falls back
// to exactly what it was before.
let _cache = null;

function setUserScriptCache(cache) {
    _cache = (cache && typeof cache.read === 'function' && typeof cache.write === 'function')
        ? cache
        : null;
}

/**
 * The URL to fetch the userscript from, pinned to a version when possible.
 *
 * Returns an object rather than a string so the caller can log which version
 * it injected — the absence of that one line is what made a version skew take
 * two sessions to notice.
 */
function userScriptSource() {
    if (_pinnedUrl && (Date.now() - _pinnedAt) < VERSION_CACHE_MS) {
        return Promise.resolve({ url: _pinnedUrl, version: _pinnedVersion, pinned: true });
    }
    const unpinned = { url: USERSCRIPT_UNPINNED, version: null, pinned: false };
    let settled = false;
    return new Promise((resolve) => {
        const giveUp = setTimeout(() => {
            if (settled) return;
            settled = true;
            resolve(unpinned);
        }, VERSION_LOOKUP_TIMEOUT_MS);

        fetch('https://registry.npmjs.org/' + USERSCRIPT_PKG + '/latest', {
            headers: { accept: 'application/json', 'cache-control': 'no-cache' }
        })
            .then((res) => (res && res.ok ? res.json() : null))
            .then((doc) => {
                if (settled) return;
                settled = true;
                clearTimeout(giveUp);
                const version = doc && typeof doc.version === 'string' ? doc.version : '';
                // Anything that is not a plain version becomes part of a URL
                // this then fetches, so it is checked rather than trusted.
                if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) {
                    resolve(unpinned);
                    return;
                }
                _pinnedVersion = version;
                _pinnedUrl = 'https://cdn.jsdelivr.net/npm/' + USERSCRIPT_PKG + '@' + version + '/dist/userScript.js';
                _pinnedAt = Date.now();
                resolve({ url: _pinnedUrl, version: version, pinned: true });
            })
            .catch(() => {
                if (settled) return;
                settled = true;
                clearTimeout(giveUp);
                resolve(unpinned);
            });
    });
}

// Generous: nothing waits on this, and the 5.5 TV needs about 12 s for the
// bundle at launch.
const KEPT_REFRESH_TIMEOUT_MS = 120000;
let _keptRefreshRunning = false;

/**
 * Brings the kept copy up to the version npm calls latest, outside any launch.
 *
 * A launch only waits KEPT_AFTER_MS for the CDN before injecting the kept
 * copy, and on the 5.5 TV the CDN takes about 12 s, so a new release only
 * ran from the launch after the one that downloaded it. Refreshing the copy
 * while the service idles means the next launch already has it. Downloads
 * only when the versions differ; resolves to true when the copy was replaced.
 */
function refreshKeptUserScript(relayLog) {
    if (!_cache || _keptRefreshRunning) return Promise.resolve(false);
    _keptRefreshRunning = true;
    const log = (level, message) => {
        if (typeof relayLog === 'function') {
            relayLog({ ts: new Date().toISOString(), level: level, context: 'Injector', message: message });
        }
    };
    let version = null;
    return userScriptSource()
        .then((src) => {
            // Without a version there is nothing to compare, and the
            // unversioned URL cannot say which release it served.
            if (!src.pinned || !src.version) return false;
            version = src.version;
            const kept = _cache.read();
            if (kept && kept.version === version) return false;
            return fetch(src.url, { timeout: KEPT_REFRESH_TIMEOUT_MS })
                .then((res) => {
                    if (!res || !res.ok) {
                        throw new Error('HTTP ' + (res ? res.status : 'no response') + ' at ' + src.url);
                    }
                    return res.text();
                })
                .then((text) => {
                    if (!text || text.length < 10000) {
                        throw new Error('only ' + (text ? text.length : 0) + ' bytes at ' + src.url);
                    }
                    if (!_cache.write(version, text)) return false;
                    log('INFO', 'kept userscript refreshed in the background: '
                        + (kept ? kept.version : 'none') + ' -> ' + version + ', used from the next launch');
                    return true;
                });
        })
        .catch((err) => {
            // Retried on the next round; a launch still fetches on its own.
            log('WARN', 'background refresh of the kept userscript'
                + (version ? ' to ' + version : '') + ' failed: ' + (err && err.message || err));
            return false;
        })
        .then((replaced) => {
            _keptRefreshRunning = false;
            return replaced;
        });
}

const CONNECT_PROBE_MAX_ATTEMPTS = 20;
const CONNECT_PROBE_RETRY_DELAY_MS = 100;

function connectToDebugger(host, port, args, relayLog, sessionId, attempt, probeAttempt) {
    if (probeAttempt === undefined) probeAttempt = 0;
    fetch(`http://${host}:${port}`).then(_ => {
        CDP({ host, port, local: true }, client => {
            if (sessionId !== _activeSessionId) {
                // A newer top-level call superseded this one while we were
                // still connecting — close this stale client, don't inject.
                try { client.close(); } catch (e) { }
                return;
            }
            // isConnecting deliberately NOT reset here — see the comment on
            // the isConnecting=true assignment in startDebugger for why it
            // now stays true for the whole session (all retries), not just
            // until a CDP socket opens.
            let injected = false;

            // Explicitly close the client on any failure path before
            // retrying, rather than only relying on the natural 'disconnect'
            // event — an evaluate() call can reject without the underlying
            // connection actually dropping, which would otherwise leave this
            // CDP client (and whatever device-side debug session it holds
            // open) dangling while a retry spins up an entirely new one.
            // Suspected of being why TizenBrew — a separate app entirely —
            // also needed several relaunches during the same broken window:
            // if debug sessions are a limited, shared, per-device resource,
            // leaked ones here would starve everyone, not just this app.
            // True once Page.navigate has resolved: youtube.com/tv is on screen
            // and the user is watching, mod or no mod.
            let navigated = false;

            function failAndRetry(reason) {
                // Every retry issues a fresh `shell:0 debug`, which LAUNCHES the
                // app and steals the foreground. That is acceptable while the
                // screen is still blank, but not once the page is up: reported
                // on 5.5, where injection failed, plain YouTube was left running,
                // and the app reopened itself every time the user tried to close
                // it. Retrying there trades a working unmodded session for an
                // app that cannot be exited.
                //
                // The executionContextCreated listener is persistent, so a later
                // context on this same connection still gets an injection
                // attempt without relaunching anything. If none ever comes, the
                // session stands down and leaves the page alone.
                if (navigated) {
                    if (typeof relayLog === 'function') {
                        relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `Not relaunching: page is already up, injection failed (${reason}). Standing down; YouTube stays usable without the mod.` });
                    }
                    try { client.close(); } catch (e) { }
                    standDown(relayLog);
                    return;
                }
                try { client.close(); } catch (e) { }
                retryOrGiveUp(sessionId, attempt, args, relayLog, reason);
            }

            client.Runtime.enable();
            // Page.enable() used to be deliberately left out: nothing here
            // listens for Page.* events, and Page.navigate() does not need it.
            // It is now called by registerNewDocProbe (before navigating),
            // only because Page.addScriptToEvaluateOnNewDocument scripts do
            // not run while the Page domain is disabled. Test only.
            const probeLog = (level, message) => {
                if (typeof relayLog === 'function') relayLog({ ts: new Date().toISOString(), level, context: 'Injector', message });
            };

            client.on('disconnect', () => {
                if (!injected) {
                    if (navigated) {
                        // Same reasoning as failAndRetry: the page is already on
                        // screen, so a relaunch would take a usable session away
                        // from the user to chase an injection that has already
                        // failed once.
                        if (typeof relayLog === 'function') {
                            relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: 'CDP disconnected after navigation without injecting; standing down rather than relaunching' });
                        }
                        standDown(relayLog);
                        return;
                    }
                    if (!sawAnyContext) {
                        // Not a transient race: the page never produced a
                        // single execution context, so another identical launch
                        // will do the same thing. Retrying regardless is what
                        // made the app reopen itself ten times with no way to
                        // exit, so this failure gets a much shorter budget.
                        noContextFailures++;
                        if (noContextFailures >= MAX_NO_CONTEXT_FAILURES) {
                            if (typeof relayLog === 'function') {
                                relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `No execution context after ${noContextFailures} sessions — standing down so the app falls back to the proxy path` });
                            }
                            standDown(relayLog);
                            return;
                        }
                    }
                    retryOrGiveUp(sessionId, attempt, args, relayLog, 'CDP disconnected before injection succeeded');
                } else if (sessionId === _activeSessionId) {
                    // Was silent: after a night in standby the page came back
                    // without the mod and nothing said the injector had gone.
                    if (typeof relayLog === 'function') {
                        relayLog({ ts: new Date().toISOString(), level: 'WARN', context: 'Injector', message: 'CDP connection closed after injection; reconnecting to port ' + port + ' so a reload still gets the mod' });
                    }
                    // The session's CDP connection has now genuinely ended
                    // (the injected youtube.com/tv session is over) — only
                    // now is it safe to clear isConnecting. See the comment
                    // below on why it must NOT clear the moment injection
                    // succeeds.
                    isConnecting = false;
                    _injectedSession = false;
                    // The app is still running in debug mode on this port, so
                    // the connection can simply be opened again — no relaunch.
                    reattach(host, port, relayLog, sessionId, () => currentModFile(), 0);
                }
            });

            function logNonFatal(label) {
                return e => {
                    if (typeof relayLog === 'function') {
                        relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `${label} FAILED (non-fatal): ${e && e.stack || e}` });
                    }
                };
            }

            // Confirmed on-device (earlier investigation): standalone
            // reliably worked exactly once after any cache clear, then
            // broke on every subsequent launch until cache/data was cleared
            // again — believed at the time to be genuinely stale
            // cache/cookies/storage, so this cleared all of it (including
            // cookies and localStorage, where the login session lives)
            // before every single navigation.
            //
            // Now believed to have actually been the isConnecting/self-
            // relaunch races fixed elsewhere in this file: confirmed
            // on-device that the app was relaunching itself every ~3-4s
            // continuously (48 "index.html script started" cycles logged
            // for what looked like a handful of app opens), which called
            // this cleanup — and wiped cookies — every single cycle, not
            // just once per real app open. That's why login never
            // persisted. With the self-relaunch loop fixed, clearing the
            // actual login session on every launch is no longer worth the
            // cost of forcing re-login every time. Only the HTTP resource
            // cache is cleared now — cookies/localStorage/IndexedDB (where
            // the login session lives) are left alone. If stale-cache
            // symptoms reappear on retest, that'll need its own targeted
            // fix rather than reinstating a full wipe.
            // Network.enable() is only needed transiently, to issue the two
            // calls below — it's disabled again immediately after, not left
            // on for the rest of the session. Confirmed by comparison with
            // TizenBrew's own debugger.js (same CDP-injection job, same mod,
            // does not hang on long sessions): it never enables the Network
            // domain at all. Left enabled, CDP tracks every single network
            // request for the whole session — every video segment fetch
            // during playback — which plausibly explains a standalone-only
            // hang after ~15 minutes of video that doesn't happen under
            // TizenBrew with the identical mod version.
            const preNavigateCleanup = client.Network.enable()
                .then(() => client.Network.setCacheDisabled({ cacheDisabled: true }).catch(logNonFatal('Network.setCacheDisabled')))
                .then(() => client.Network.clearBrowserCache().catch(logNonFatal('Network.clearBrowserCache')))
                .then(() => client.Network.disable().catch(logNonFatal('Network.disable')))
                .catch(logNonFatal('pre-navigate cleanup chain'));

            // Only start log-polling after injection has actually succeeded
            // once, not immediately alongside Page.navigate() — keeps it
            // fully out of the way of the critical early injection window.
            let logPollStarted = false;
            // Bounds the "Cannot find context" tolerance below — if this
            // connection never lands a single successful injection after
            // several tries, fall back to a real retry instead of waiting
            // forever with isConnecting stuck true and no mod ever injected.
            let contextRaceMisses = 0;
            const MAX_CONTEXT_RACE_MISSES = 5;
            // Whether any execution context was seen at all this session. If
            // none was, re-issuing an identical debug launch cannot help — and
            // each re-issue relaunches the app and steals the foreground, so
            // the user cannot even exit while it repeats.
            let sawAnyContext = false;

            // Fetched once per session and reused for every
            // executionContextCreated event, not re-fetched from the CDN
            // each time. YouTube's own page can create several execution
            // contexts in quick succession while it settles (login
            // redirects, SPA transitions) — re-fetching the whole userscript
            // over the network for each one meant the injection attempt was
            // frequently still fetching by the time that particular context
            // was already replaced ("Cannot find context with specified
            // id"), losing the race — worse on slower hardware (5.5).
            // Started immediately (not lazily on first context) so it's
            // already in flight/cached by the time any context appears.
            // A pinned URL can 404, and this used to inject the 404.
            //
            // The version comes from the npm registry, which has it the moment
            // it is published. jsDelivr has to pull it from npm afterwards, and
            // that is not instant: measured on one release, the pinned path
            // answered 404 or 502 for every attempt across three and a half
            // minutes before catching up. For that whole window this TV asks
            // npm, is told 1.30.930, builds the pinned URL, and gets an error
            // page.
            //
            // res.ok was never checked, so res.text() handed back the body of
            // that error page and it was injected as the userscript. Not a
            // failed injection — a successful injection of nothing useful,
            // which looks from the sofa like TizenTube simply not loading.
            //
            // So the response is checked, and a pinned URL that will not serve
            // falls back to the unversioned one. That is slightly stale by
            // design — jsDelivr caches its idea of "latest" for twelve hours —
            // and slightly stale is worth far more than an error page.
            // The kept copy, or the unversioned URL if there is none.
            //
            // In that order, because the unversioned URL is the only thing
            // here whose age is unknown — jsDelivr caches "latest" for twelve
            // hours — while a kept copy is some exact release that was
            // fetched and size-checked. An older release that says which one
            // it is beats a newer-looking one that does not.
            const afterPinnedFailed = (src, why) => {
                const kept = _cache ? _cache.read() : null;
                if (kept) {
                    if (typeof relayLog === 'function') {
                        relayLog({
                            ts: new Date().toISOString(), level: 'WARN', context: 'Injector',
                            message: 'pinned userscript ' + src.version + ' ' + why
                                + ' Using the copy kept on this TV instead: ' + kept.version
                                + (kept.version === src.version
                                    ? ' — the same release, so nothing is lost.'
                                    : ' — an older release than the ' + src.version + ' this install expects.')
                        });
                    }
                    return Promise.resolve(kept.source);
                }
                if (typeof relayLog === 'function') {
                    relayLog({
                        ts: new Date().toISOString(), level: 'WARN', context: 'Injector',
                        message: 'pinned userscript ' + src.version + ' ' + why
                            + ' No copy is kept on this TV yet, so falling back to the unversioned URL,'
                            + ' whose age is unknown — jsDelivr caches it for twelve hours.'
                    });
                }
                return fetchUserScript({ url: USERSCRIPT_UNPINNED, version: null, pinned: false }, false);
            };

            const fetchUserScript = (src, allowFallback) => {
                return fetch(src.url).then((res) => {
                    if (!res || !res.ok) {
                        const status = res ? res.status : 'no response';
                        if (allowFallback && src.pinned) {
                            return afterPinnedFailed(src, 'gave HTTP ' + status + ' at ' + src.url
                                + ' — jsDelivr has probably not pulled it from npm yet.');
                        }
                        throw new Error('userscript fetch failed with HTTP ' + status + ' at ' + src.url);
                    }
                    return res.text().then((text) => {
                        // An error page is not always an error status. Anything
                        // this short is not the bundle, which is megabytes.
                        if (!text || text.length < 10000) {
                            if (allowFallback && src.pinned) {
                                return afterPinnedFailed(src, 'returned only '
                                    + (text ? text.length : 0) + ' bytes, which cannot be the bundle.');
                            }
                            throw new Error('userscript body was only ' + (text ? text.length : 0) + ' bytes');
                        }
                        // The one line whose absence cost two sessions: what was
                        // actually injected, and from where.
                        if (typeof relayLog === 'function') {
                            relayLog({
                                ts: new Date().toISOString(), level: 'INFO', context: 'Injector',
                                message: 'userscript ' + (src.version || 'unpinned') + ' fetched from '
                                    + src.url + ' (' + text.length + ' bytes)'
                            });
                        }
                        // Kept only for a pinned fetch: a copy is useful
                        // because it is a known release, and the unversioned
                        // URL cannot say which one it served.
                        if (src.pinned && src.version && _cache) {
                            try { _cache.write(src.version, text); } catch (e) { }
                        }
                        return text;
                    });
                });
            };

            const networkModFile = userScriptSource().then((src) => fetchUserScript(src, true));
            // The page is already loading without the mod while this fetches.
            // Measured on the 5.0 TV: 12 s from launch to the CDN answering,
            // all of it plain YouTube with ads on screen. With a copy kept on
            // the TV, wait only briefly for the network and use the copy if it
            // is slower; the network result still updates the copy for next
            // time (fetchUserScript writes it).
            const modFilePromise = (() => {
                const kept = _cache ? _cache.read() : null;
                if (!kept) return networkModFile;
                return new Promise((resolve) => {
                    let settled = false;
                    const useKept = (why) => {
                        if (settled) return;
                        settled = true;
                        if (typeof relayLog === 'function') {
                            relayLog({ ts: new Date().toISOString(), level: 'INFO', context: 'Injector', message: 'using the userscript kept on this TV (' + kept.version + '): ' + why });
                        }
                        resolve(kept.source);
                    };
                    const timer = setTimeout(() => useKept('the CDN took longer than ' + KEPT_AFTER_MS + ' ms'), KEPT_AFTER_MS);
                    networkModFile.then((text) => {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timer);
                        resolve(text);
                    }, (err) => {
                        clearTimeout(timer);
                        useKept('the CDN failed: ' + (err && err.message || err));
                    });
                });
            })();
            // modFilePromise settles once, so when the kept copy won the race
            // every later context of this session got that old copy too, even
            // after the CDN had delivered the new one a second later. Seen on
            // the 6.5 TV: kept 1.31.800 won by 1 s at 09:00, 1.31.840 arrived
            // at 09:00:14, and both wake reloads that day (10:19, 13:18) still
            // injected 1.31.800. Later contexts (reloads, reattach) now take
            // the network copy once it is there.
            let networkModFileText = null;
            networkModFile.then((text) => { networkModFileText = text; }, () => { });
            const currentModFile = () => modFilePromise.then((modFile) => networkModFileText || modFile);

            client.on('Runtime.executionContextCreated', m => {
                // Matches TizenBrew's own debugger.js: only inject into the
                // main-frame/default context, not workers, iframes, or
                // isolated worlds. Previously every context creation
                // triggered a full injection attempt regardless of type —
                // plausibly contributing to the "Cannot find context" races
                // (non-default contexts tend to be shorter-lived) and to
                // wasted work over a long session as more of them appear.
                const auxData = (m.context && m.context.auxData) || {};
                sawAnyContext = true;
                noteProgress();
                if (typeof relayLog === 'function') {
                    relayLog({ ts: new Date().toISOString(), level: 'INFO', context: 'Injector', message: `executionContextCreated id=${m.context && m.context.id} auxData=${JSON.stringify(auxData)}` });
                }
                // Only skip contexts that positively declare themselves NOT
                // default. The check used to be `if (!auxData.isDefault)`,
                // which also skipped every context whose auxData omits the
                // field entirely — and Cobalt does omit it. Captured on-device:
                // CDP connected, Page.navigate ran, contexts were created, and
                // not one injection was ever attempted; the session then hit
                // the safety net as "CDP disconnected before injection
                // succeeded" and relaunched the app, ten times over.
                if (auxData.isDefault === false) return;
                readNewDocProbe(client, m.context.id, 'beforeInject', probeLog);
                currentModFile().then(modFile => {
                    // Marker so the userscript can tell it's running under this
                    // standalone app even though this path loads real youtube.com
                    // directly (window.location.hostname isn't 'localhost' here,
                    // unlike the proxy path).
                    // A home bar tile's request, if the app was started from one;
                    // homeBarPreview.js opens it. JSON.stringify, so nothing in
                    // it can become code.
                    let launchAction = null;
                    try { launchAction = _homeBarHooks && typeof _homeBarHooks.launchAction === 'function' ? _homeBarHooks.launchAction() : null; } catch (e) { }
                    return client.Runtime.evaluate({ expression: `window.__ttStandalone = true;\nwindow.__tizenTubeStandaloneVersion = ${JSON.stringify(standaloneVersion)};\nwindow.__ttLaunchAction = ${JSON.stringify(launchAction)};\n` + modFile, contextId: m.context.id });
                }).then(() => {
                    readNewDocProbe(client, m.context.id, 'afterInject', probeLog);
                    injected = true;
                    // Exempts this session from the stale guard: once injected it
                    // legitimately sits idle for as long as the user watches.
                    _injectedSession = true;
                    noteProgress();
                    // isConnecting deliberately stays true here, not false —
                    // confirmed on-device: the debug-launched app instance's
                    // OWN index.html script keeps running in the background
                    // even after Page.navigate() has already moved the
                    // visible page to youtube.com/tv (its pending
                    // launchAppControl success callback fires regardless).
                    // That stale callback calls useInjectorOrProxy() again,
                    // and previously — since isConnecting had just gone
                    // false right here — it would see "no session in
                    // progress" and start a whole NEW debug-launch cycle,
                    // tearing down the session that had just started working.
                    // Confirmed on-device: 48 "index.html script started"
                    // cycles logged for what looked like a handful of app
                    // opens, continuously wiping cookies (preNavigateCleanup
                    // runs every cycle) and occasionally losing the injection
                    // race against YouTube's own login-flow navigations.
                    // isConnecting now only clears once the CDP connection
                    // for this successful session actually disconnects (see
                    // the 'disconnect' handler above) — i.e. once the
                    // injected session has genuinely ended.
                    if (typeof relayLog === 'function') {
                        relayLog({ ts: new Date().toISOString(), level: 'INFO', context: 'Injector', message: `Injection evaluate() succeeded for contextId=${m.context.id}` });
                    }
                    if (!logPollStarted) {
                        logPollStarted = true;
                        pollLogQueue(client, relayLog);
                    }
                }).catch(e => {
                    const msg = e && e.message || String(e);
                    if (typeof relayLog === 'function') {
                        relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `Injection evaluate() FAILED for contextId=${m.context.id}: ${e && e.stack || e}` });
                    }
                    // "Cannot find context with specified id" means the page
                    // itself already moved on (e.g. YouTube's own SPA
                    // creating/replacing contexts during its own bootstrap)
                    // before our evaluate() call landed — a transient race,
                    // not a real connection failure. Page.navigate() already
                    // succeeded independently of this, so the page is often
                    // already loading/working fine. Confirmed on-device:
                    // treating this like every other failure and calling
                    // failAndRetry issued a brand new shell:0 debug command
                    // against an app that was already running — which,
                    // observed repeatedly, gets no response at all (Tizen
                    // silently ignores a redundant debug-launch on an
                    // already-debugging app) — burning the full 20s
                    // safety-net timeout on every one of the 10 retry
                    // attempts for nothing, while YouTube sat there already
                    // loaded. The 'Runtime.executionContextCreated' listener
                    // above is persistent, not one-shot, so it already gets
                    // another shot at the next context on this same
                    // connection without needing a whole new session.
                    if (msg.indexOf('Cannot find context') !== -1) {
                        contextRaceMisses++;
                        if (contextRaceMisses < MAX_CONTEXT_RACE_MISSES) return;
                    }
                    failAndRetry(`injection evaluate() failed: ${msg}`);
                });
            });

            // Wait for the cleanup attempts above so the clear actually takes
            // effect before this navigation, rather than racing it.
            // newDocProbe test: registered before navigating, so the probe can
            // run in the page this navigation creates. Capped at 2 s so a TV
            // that never answers cannot hold the launch up.
            preNavigateCleanup.then(() => new Promise((resolve) => {
                setTimeout(resolve, 2000);
                registerNewDocProbe(client, probeLog).then(resolve);
            })).then(() => {
                return client.Page.navigate({ url: `https://youtube.com/tv?additionalDataUrl=http%3A%2F%2Flocalhost%3A8085%2Fdial%2Fapps%2FYouTube${args ? `&${args}` : ''}` });
            }).then(() => {
                navigated = true;
                noteProgress();
            }).catch(e => {
                if (typeof relayLog === 'function') {
                    relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `Page.navigate FAILED: ${e && e.stack || e}` });
                }
                failAndRetry(`Page.navigate failed: ${e && e.message || e}`);
            });

            // Confirmed on-device (Tizen 5.5): Cobalt's CDP implementation
            // doesn't support this method at all ('Page.setBypassCSP' wasn't
            // found) — an unhandled rejection right alongside Page.navigate().
            // Injection here is via Runtime.evaluate() of the userscript text
            // directly, not a page-loaded <script src> that CSP would block,
            // so this call was never actually load-bearing for injection to
            // work; catch it so an unsupported protocol method can't produce
            // an unhandled rejection here regardless of whether it's also
            // contributing to the connection instability seen on both TVs.
            client.Page.setBypassCSP({ enabled: true }).catch(e => {
                if (typeof relayLog === 'function') {
                    relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `Page.setBypassCSP FAILED (non-fatal, not required for eval-based injection): ${e && e.stack || e}` });
                }
            });
        })
    }).catch(e => {
        if (sessionId !== _activeSessionId) return; // superseded, stop waiting
        // Confirmed: safetyTimeout is already cleared right before
        // connectToDebugger is called (once the debug shell responded), so
        // this was the one remaining unbounded retry loop in this file —
        // if the CDP port never actually comes up, this spun a fetch every
        // 100ms forever with zero logging and no other safety net covering
        // it. Bounded locally (2s total) before falling back to the
        // existing session-level retry/give-up machinery, which re-issues
        // a fresh shell:0 debug rather than continuing to probe a port
        // that may never open.
        if (probeAttempt >= CONNECT_PROBE_MAX_ATTEMPTS) {
            if (typeof relayLog === 'function') {
                relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `CDP port ${port} never came up after ${CONNECT_PROBE_MAX_ATTEMPTS} probes: ${e && e.message || e}` });
            }
            return retryOrGiveUp(sessionId, attempt, args, relayLog, `CDP port never opened: ${e && e.message || e}`);
        }
        return setTimeout(() => connectToDebugger(host, port, args, relayLog, sessionId, attempt, probeAttempt + 1), CONNECT_PROBE_RETRY_DELAY_MS);
    })
}

const CAN_CONNECT_MAX_ATTEMPTS = 10;
const CAN_CONNECT_RETRY_DELAY_MS = 500;

// A refused connection is the daemon not being up yet, which on a cold boot it
// is not.
//
// Reported four times: the app opens, YouTube loads, the mod is not there,
// and restarting the app fixes it. The log of one such launch, filed under
// the generic name because the page never came up to say which TV it was:
//
//   06:33:06  canConnectToDaemon attempt 1/10 failed, retrying:
//             connect ECONNREFUSED 127.0.0.1:8001
//   …          attempts 2 through 10, all the same
//   06:33:11  giving up after 10 attempts
//   06:33:11  getState → {"canConnectToDaemon":false,…}
//
// Ten attempts half a second apart is five seconds, and then the CDP path
// stands down for the rest of the service run. Five seconds is simply not
// long enough for the Tizen developer daemon to come up on a TV that has
// just been switched on — the app is started by the system at the same time
// as everything else, and nothing makes port 8001 ready first. A restart
// works because by then the daemon has been listening for minutes.
//
// So a refusal gets its own, much longer budget. It is the one error that
// means "not yet" rather than "not ever": the port is closed, which is what a
// service that has not finished starting looks like. Anything else — a
// timeout, a parse failure, a response without a device block — keeps the
// original ten attempts, because those describe a daemon that answered badly
// rather than one that has not answered at all.
//
// Ninety seconds, in half-second steps. Long enough to cover a slow boot,
// and it costs nothing on a TV that was already on: the first attempt
// succeeds and none of this is reached.
const REFUSED_MAX_ATTEMPTS = 180;

/** Whether this failure means the daemon is not listening yet. */
function isConnectionRefused(err) {
    try {
        const code = err && (err.code || (err.cause && err.cause.code));
        if (code === 'ECONNREFUSED') return true;
        // node-fetch wraps it, and the code is not always carried through.
        return /ECONNREFUSED/.test(String((err && err.message) || ''));
    } catch (_) {
        return false;
    }
}

// getState (index.js) polls this every ~1s during normal operation, so it
// must always resolve quickly — never reject, never hang indefinitely.
// Previously any failure (network hiccup, JSON parse error, anything) just
// called canConnectToDaemon() again immediately, recursively, with no
// delay, no attempt limit, and no logging — a silent, unbounded tight loop
// if the local Tizen debug-info endpoint ever started failing. Confirmed
// on-device: a session got stuck with isConnecting true for minutes, with
// zero [Injector] log lines the entire time — consistent with being stuck
// somewhere before the ADB-connect stage (which does have its own
// timeout/logging), and this was the one remaining unbounded, unlogged
// retry in that path. Bounded here with backoff and (when a relayLog is
// given, i.e. only the startDebugger call site, not every getState poll)
// logging on each failure — after exhausting attempts, resolves with
// canConnectToDaemon:false rather than hanging forever.
// Set once the CDP path has proven it cannot work on this device/firmware.
// Reported on-device: with injection failing, every retry re-launched the app
// in debug mode, which steals the foreground — so the app could not be exited
// at all until the whole retry budget was spent. Reporting the daemon as
// unavailable makes index.html take the proxy path instead, which injects the
// userscript itself, needs no debugger, and leaves the app usable and exitable.
let _stoodDown = false;
const MAX_NO_CONTEXT_FAILURES = 2;
let noContextFailures = 0;

// Stale-session guard.
//
// isConnecting only clears at two terminal points: a successful injection's CDP
// connection ending, or standing down. Both depend on something happening. A
// session that neither finishes nor disconnects therefore leaves isConnecting
// true forever, and index.html — which only takes the CDP path when
// isConnecting is false — is locked out for the rest of the service's life.
//
// That is what a capture showed: the log opened with "Retrying (attempt 1/10)"
// and the very first getState of a freshly started app already reported
// isConnecting:true, i.e. a session left over from a previous run that no
// longer had any way to complete. Reinstalling cleared it only because that
// restarts the service process.
//
// The threshold is measured from the last sign of progress rather than from the
// session start, so a legitimately long retry cycle is never cut off — every
// attempt, shell reply and CDP event refreshes it. A session that has already
// injected is exempt entirely: staying connected with nothing happening is
// exactly what a normal viewing session looks like.
const STALE_PROGRESS_MS = 45000;
let _lastProgressAt = 0;
let _injectedSession = false;

function noteProgress() { _lastProgressAt = Date.now(); }

function isStaleConnecting() {
    if (!isConnecting || _injectedSession) return false;
    if (!_lastProgressAt) return false;
    return (Date.now() - _lastProgressAt) > STALE_PROGRESS_MS;
}

function standDown(relayLog) {
    _stoodDown = true;
    isConnecting = false;
    _injectedSession = false;
    if (typeof relayLog === 'function') {
        relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: 'CDP injection stood down for this service run; falling back to the proxy path' });
    }
}

// What the daemon says about developer mode, in whichever shape it says it.
//
// The check used to be `developerMode === '1'` against the raw value. Reported
// on another fork as the reason a TV with developer mode plainly ON still took
// the proxy path: some daemons answer with the number 1, or true, or 'on',
// and a strict comparison against the string reads every one of those as off.
// Trimmed and lower-cased, because a trailing space has the same effect.
function developerModeOn(value) {
    if (value === true || value === 1) return true;
    const text = String(value === undefined || value === null ? '' : value).trim().toLowerCase();
    return text === '1' || text === 'true' || text === 'on' || text === 'enabled';
}

// Developer mode sends the TV's debug traffic to this address. Both spellings
// are the same address: Tizen reports the second on some builds.
function developerIpIsLoopback(value) {
    const text = String(value === undefined || value === null ? '' : value).trim();
    return text === '127.0.0.1' || text === '1.0.0.127';
}

// Logged once per distinct answer, so a TV that reports something new can be
// named from a capture rather than guessed at. A device with developer mode off
// is the ordinary case and says so every poll; only the shape is interesting.
let _lastDaemonShape = null;

function noteDaemonShape(device, relayLog, verdict) {
    if (typeof relayLog !== 'function') return;
    const shape = typeof device.developerIP + ':' + String(device.developerIP)
        + '|' + typeof device.developerMode + ':' + String(device.developerMode) + '|' + verdict;
    if (shape === _lastDaemonShape) return;
    _lastDaemonShape = shape;
    relayLog({
        ts: new Date().toISOString(), level: 'INFO', context: 'Injector',
        message: `daemon reports developerIP=${JSON.stringify(device.developerIP)} developerMode=${JSON.stringify(device.developerMode)} -> canConnectToDaemon=${verdict}`
    });
}

function canConnectToDaemon(relayLog, attempt) {
    if (attempt === undefined) attempt = 0;
    // Answered before touching the network: once stood down, nothing should
    // start another debug launch for the rest of this service's life.
    if (_stoodDown) return Promise.resolve({ canConnectToDaemon: false, ip: null, isConnecting: false });
    // Release a wedged session so the caller can start a fresh one instead of
    // polling a flag that will never clear. Bumping the session id makes the
    // stale session's own callbacks abort the moment they next check, using the
    // same supersede mechanism a new top-level call already relies on.
    if (isStaleConnecting()) {
        if (typeof relayLog === 'function') {
            relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `isConnecting was stuck with no progress for ${Math.round((Date.now() - _lastProgressAt) / 1000)}s — releasing it so a new attempt can start` });
        }
        _activeSessionId++;
        isConnecting = false;
        _lastProgressAt = 0;
    }
    return fetch('http://127.0.0.1:8001/api/v2/').then(res => res.json())
        .then(json => {
            // A response without a device block used to throw here and land in
            // the catch below, which then reported it as a failed fetch and
            // burned a retry on a request that had in fact succeeded.
            const device = (json && json.device) || {};
            const verdict = developerIpIsLoopback(device.developerIP) && developerModeOn(device.developerMode);
            noteDaemonShape(device, relayLog, verdict);
            return { canConnectToDaemon: verdict, ip: device.ip || null, isConnecting };
        }).catch(e => {
            // A refused connection waits much longer than anything else: see
            // REFUSED_MAX_ATTEMPTS. The budget is chosen per failure rather
            // than once, so a boot that refuses for a minute and then answers
            // badly still gets the short budget for the bad answers.
            const refused = isConnectionRefused(e);
            const budget = refused ? REFUSED_MAX_ATTEMPTS : CAN_CONNECT_MAX_ATTEMPTS;
            if (attempt >= budget) {
                if (typeof relayLog === 'function') {
                    relayLog({
                        ts: new Date().toISOString(), level: 'ERROR', context: 'Injector',
                        message: `canConnectToDaemon giving up after ${budget} attempts`
                            + (refused ? ` (${Math.round(budget * CAN_CONNECT_RETRY_DELAY_MS / 1000)}s of a refused port 8001,`
                                + ' so the developer daemon never came up)' : '')
                            + `: ${e && e.message || e}`
                    });
                }
                return { canConnectToDaemon: false, ip: null, isConnecting };
            }
            // Only the occasional one is logged while waiting out a refusal.
            // A hundred and eighty lines saying the port is still closed would
            // bury the one that matters, and the count is in each line anyway.
            const worthLogging = !refused || attempt === 0 || (attempt + 1) % 20 === 0;
            if (typeof relayLog === 'function' && worthLogging) {
                relayLog({
                    ts: new Date().toISOString(), level: refused ? 'WARN' : 'ERROR', context: 'Injector',
                    message: `canConnectToDaemon attempt ${attempt + 1}/${budget} failed, retrying`
                        + (refused ? ' — port 8001 is closed, which is what a developer daemon that has'
                            + ' not finished starting looks like' : '')
                        + `: ${e && e.message || e}`
                });
            }
            return new Promise(resolve => setTimeout(resolve, CAN_CONNECT_RETRY_DELAY_MS))
                .then(() => canConnectToDaemon(relayLog, attempt + 1));
        });
}

function startDebugger(args, relayLog, sessionId, attempt) {
    if (sessionId === undefined) {
        // Fresh top-level call (not a retry) — starts a new session,
        // superseding any retry loop still in flight from a previous one.
        _activeSessionId++;
        sessionId = _activeSessionId;
        // Set for the ENTIRE session up front, not just once an ADB/CDP
        // socket happens to be open. Confirmed on-device: every retry-path
        // handler below used to reset this back to false right before
        // scheduling its retry, leaving a real window (the 750ms
        // RETRY_DELAY_MS gap, or longer) where a freshly (re)launched
        // index.html could poll getState, see isConnecting:false, and
        // conclude "ready" — triggering its OWN brand-new top-level
        // /tizentube/debugger call. That call resets _activeSessionId's
        // attempt counter back to 0, which silently defeats
        // MAX_RETRY_ATTEMPTS forever: every hijack is itself a real
        // shell:0 debug launch (it steals the foreground, matching "closes
        // itself / reopens itself even from another app"), and each one
        // re-arms a fresh 10-attempt budget instead of ever reaching it.
        // Only a TV reboot (wiping this module's in-memory state) broke
        // the cycle. isConnecting now only goes false at the two true
        // terminal points: a successful injection, or actually giving up
        // after MAX_RETRY_ATTEMPTS.
        isConnecting = true;
        _injectedSession = false;
        noteProgress();
    } else if (sessionId !== _activeSessionId) {
        return Promise.resolve(false); // superseded, abort silently
    }
    if (attempt === undefined) attempt = 0;

    return canConnectToDaemon(relayLog).then(res => {
        if (!res.canConnectToDaemon) {
            // Previously a silent `return false` here — isConnecting was
            // already set true for this session and nothing on this path
            // ever reset it, so a genuine (not just transiently-failing)
            // canConnectToDaemon:false result left the session stuck
            // forever with zero logging. Route it through the same
            // retry/give-up machinery as every other failure path instead.
            retryOrGiveUp(sessionId, attempt, args, relayLog, 'canConnectToDaemon returned false (developer mode / Host PC IP not set to 127.0.0.1?)');
            return false;
        }
        if (sessionId !== _activeSessionId) return false; // superseded while checking
        const client = adbhost.createConnection({ host: '127.0.0.1', port: 26101 });

        // This attempt ends once: either with the inspector port (after which
        // an error on the SDB socket no longer matters) or with one retry.
        let attemptOver = false;
        let connectTimeout = null;
        let safetyTimeout = null;
        const failAttempt = (reason) => {
            if (attemptOver) return;
            attemptOver = true;
            clearTimeout(connectTimeout);
            clearTimeout(safetyTimeout);
            closeAdbClient(client);
            retryOrGiveUp(sessionId, attempt, args, relayLog, reason);
        };

        // No 'error' listener previously existed on this stream at all — in
        // Node, an EventEmitter that emits 'error' with zero listeners
        // throws, which can crash the whole service process uncaught. That
        // would explain a service that silently disappears mid-attempt with
        // no log line at all (relayLog itself needs the process alive).
        client._stream.on('error', (err) => {
            // Once closed by us, a missing answer is the safety net's to report.
            if (sessionId !== _activeSessionId || attemptOver || client._ttClosed) return;
            if (typeof relayLog === 'function') {
                relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `ADB stream error before shell command: ${err && err.stack || err}` });
            }
            failAttempt(`ADB stream error: ${err && err.message || err}`);
        });

        // 'connect' never firing at all (daemon busy/unreachable) was
        // previously an indefinite, silent hang — nothing else in this
        // function would ever run, and no timeout existed to notice.
        connectTimeout = setTimeout(() => {
            if (sessionId !== _activeSessionId) {
                closeAdbClient(client);
                return;
            }
            if (typeof relayLog === 'function') {
                relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: 'ADB stream never connected within 5s' });
            }
            failAttempt('ADB stream connect timeout');
        }, 5000);

        client._stream.on('connect', () => {
            clearTimeout(connectTimeout);
            if (sessionId !== _activeSessionId) {
                closeAdbClient(client);
                return;
            }
            const packageId = tizen.application.getAppInfo().packageId;
            if (typeof relayLog === 'function') {
                relayLog({ ts: new Date().toISOString(), level: 'INFO', context: 'Injector', message: `ADB connected, requesting shell:0 debug ${packageId}.TizenTubeStandalone` });
            }

            // Safety net: without this, a stuck attempt (no debug shell
            // response, no CDP connection) would hang until something else
            // intervened. Confirmed on-device: because the service is
            // long-running in the background, that stuck state persisted
            // across every subsequent app launch until a full TV reboot
            // killed the service process. Re-armed on every retry attempt
            // (not just the first) so the whole retry budget (up to
            // MAX_RETRY_ATTEMPTS) is covered, not just one attempt's worth —
            // harmless no-op if a connection already succeeded by the time
            // this fires. Does NOT touch isConnecting — see the comment on
            // isConnecting=true in startDebugger for why it stays true
            // across every retry in this session, only going false at the
            // two true terminal points (success, or actually giving up).
            const appId = `${packageId}.TizenTubeStandalone`;
            const launch = () => {
                if (sessionId !== _activeSessionId) {
                    closeAdbClient(client);
                    return;
                }
                if (attemptOver) return;
                let shellAnswered = false;
                safetyTimeout = setTimeout(() => {
                    if (sessionId !== _activeSessionId) return;
                    if (!shellAnswered) _debugShellSilent = true;
                    if (typeof relayLog === 'function') {
                        relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `Safety-net timeout: ${shellAnswered ? 'no CDP connection' : 'no answer to shell:0 debug'} within 20s` });
                    }
                    failAttempt('safety-net 20s timeout');
                }, 20000);

                // Always end this ADB stream, whether or not the debug line
                // ever appears — previously only happened inside the
                // dataString.includes('debug') branch, leaving the stream open
                // indefinitely on any attempt where that never matched. An ADB
                // host connection never released is exactly the kind of leak
                // that could starve later debug-session attempts, from this
                // app or (if it's a shared, per-device resource) any other.
                const streamEndFallback = setTimeout(() => closeAdbClient(client), 5000);

                noteProgress();
                const shellCmd = client.createStream(`shell:0 debug ${appId}${isTizen3 ? ' 0' : ''}`);


                shellCmd.on('error', (err) => {
                    if (typeof relayLog === 'function') {
                        relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `shell:0 debug stream error: ${err && err.stack || err}` });
                    }
                    failAttempt(`shell stream error: ${err && err.message || err}`);
                });

                let reply = '';
                let portSettle = null;
                const usePort = (port) => {
                    if (attemptOver || sessionId !== _activeSessionId) return;
                    attemptOver = true;
                    clearTimeout(safetyTimeout);
                    clearTimeout(streamEndFallback);
                    try { if (_portStore) _portStore.write({ host: res.ip, port: port }); } catch (e) { }
                    connectToDebugger(res.ip, port, args, relayLog, sessionId, attempt);
                    setTimeout(() => closeAdbClient(client), 1000);
                };
                shellCmd.on('data', (data) => {
                    noteProgress();
                    shellAnswered = true;
                    _debugShellSilent = false;
                    const dataString = data.toString();
                    // Always log the raw response — previously only logged (and
                    // acted on) when it contained 'debug'; anything else (an
                    // error from the device's wascmd dispatcher, an empty/
                    // unexpected reply, a package-id mismatch after a reinstall)
                    // was silently dropped, with no way to ever see it.
                    if (typeof relayLog === 'function') {
                        relayLog({ ts: new Date().toISOString(), level: 'INFO', context: 'Injector', message: `shell:0 debug raw response: ${JSON.stringify(dataString.slice(0, 500))}` });
                    }
                    // The answer can arrive in pieces, so the port is read from
                    // everything received so far.
                    reply = (reply + dataString).slice(-4096);
                    clearTimeout(portSettle);
                    const found = parseDebugPort(reply);
                    if (!found.port) return;
                    if (found.complete) usePort(found.port);
                    else portSettle = setTimeout(() => usePort(found.port), PORT_SETTLE_MS);
                });
            };

            if (!_debugShellSilent) {
                launch();
                return;
            }
            // The last attempt got no answer at all: stop the app first, then
            // launch it (see _debugShellSilent at the top of this file).
            if (typeof relayLog === 'function') {
                relayLog({ ts: new Date().toISOString(), level: 'WARN', context: 'Injector', message: `Last shell:0 debug got no answer; requesting shell:0 kill ${appId} before launching again` });
            }
            let launched = false;
            const launchOnce = () => {
                if (launched) return;
                launched = true;
                clearTimeout(killWait);
                launch();
            };
            const killWait = setTimeout(() => {
                if (typeof relayLog === 'function') {
                    relayLog({ ts: new Date().toISOString(), level: 'WARN', context: 'Injector', message: `shell:0 kill: no answer within ${KILL_ANSWER_WAIT_MS}ms, launching anyway` });
                }
                launchOnce();
            }, KILL_ANSWER_WAIT_MS);
            let killCmd;
            try {
                killCmd = client.createStream(`shell:0 kill ${appId}`);
            } catch (e) {
                if (typeof relayLog === 'function') {
                    relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `shell:0 kill could not be sent: ${e && e.message || e}` });
                }
                launchOnce();
                return;
            }
            killCmd.on('error', (err) => {
                if (typeof relayLog === 'function') {
                    relayLog({ ts: new Date().toISOString(), level: 'ERROR', context: 'Injector', message: `shell:0 kill stream error: ${err && err.message || err}` });
                }
                launchOnce();
            });
            killCmd.on('data', (data) => {
                if (typeof relayLog === 'function') {
                    relayLog({ ts: new Date().toISOString(), level: 'INFO', context: 'Injector', message: `shell:0 kill raw response: ${JSON.stringify(data.toString().slice(0, 500))}` });
                }
                // Give the TV a moment to actually tear the app down.
                setTimeout(launchOnce, 1000);
            });
        });

        return true;
    });
}

module.exports = {
    setSyslogRelay,
    setHomeBarHooks,
    setRemoteAccessHooks,
    setDnsStateHook,
    evaluateInPage,
    hasPageSession: function () { return !!_pageClient; },
    // Without this on the list, index.js's typeof check quietly found nothing
    // and the copy was never kept or read — a no-op that would have looked
    // exactly like the cache not helping.
    setUserScriptCache,
    setDebugPortStore,
    reattachSaved,
    userScriptSource,
    refreshKeptUserScript,
    // The pinned URL if one has been resolved, for callers that cannot wait.
    lastPinnedUserScriptUrl: function () { return _pinnedUrl; },
    startDebugger,
    canConnectToDaemon
};
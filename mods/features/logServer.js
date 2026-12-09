/**
 * logServer.js — page log lines for the remote access page (standalone only)
 *
 * While the remote access page (port 8098) is open in a browser, page log
 * lines go to the standalone service, which keeps them in that page's buffer.
 * Proxy path: POST to localhost:8099/tizentube/log. CDP path: pushed into
 * window.__ttLogQueue, which injector.js drains over its CDP connection.
 *
 * The PC log receiver (scripts/log-receiver, port 3030) and the TizenBrew
 * relay that used to live here were removed; remote access replaces them.
 */

// Lowered from 300 — this queue gets JSON.stringify'd in-page, on the same
// thread as YouTube's own rendering, once per poll (injector.js
// pollLogQueue). Confirmed on-device: with regular console.* output now
// also flowing through this queue (not just the sparser file-only
// stream), the larger the worst-case backlog, the more that poll competes
// with real page work — observed as hangs during navigation specifically
// when remote logging was enabled.
const MAX_QUEUE = 100;

// The remote access page (port 8098) is open in a browser right now. Set by
// the standalone service (injector poll, or remoteAccess.js on the proxy
// path) and only ever true in standalone mode. Page lines go to that page
// only while someone is watching, so it costs nothing otherwise.
export function isRemoteViewerActive() {
    return window.__ttRemoteViewer === true;
}

/** Whether page log lines should be built and sent at all. */
export function isRelayActive() {
    return isRemoteViewerActive();
}

function pushToQueue(entry) {
    if (!Array.isArray(window.__ttLogQueue)) window.__ttLogQueue = [];
    if (window.__ttLogQueue.length < MAX_QUEUE) window.__ttLogQueue.push(entry);
}

// Long messages are split into multiple sent parts rather than truncated —
// previously a message over the length cap was cut off and the remainder
// silently discarded. Each part is sent as its own log entry, tagged
// "[i/N]", so nothing is lost — the remote page just shows consecutive
// lines instead of one long one. Chunk size is generous (not the old
// display-oriented 500) since this only bounds a single queue/HTTP
// payload, not on-screen readability (that's handled separately in
// visualConsole.js for the visual console specifically).
const MAX_MSG_CHUNK = 1000;

function buildFormatted(entry, message) {
    const ts = entry.ts || new Date().toISOString();
    const level = entry.level || 'INFO';
    const context = entry.context || 'TizenTube';
    return `[${ts}] [${level}] [${context}] ${message}`;
}

// The same deferral syslog.js explains at length: nothing about the transport
// runs on the thread that asked for the log line. Kept separate from that queue
// rather than shared, because either output must work with the other switched
// off, which is the property the two have been built around throughout.
const PROXY_FLUSH_MS = 250;
const PROXY_PER_TICK = 10;
const MAX_PROXY_QUEUE = 200;

let _proxyLogQueue = [];
let _proxyLogTimer = null;

function flushProxyLogQueue() {
    _proxyLogTimer = null;
    const batch = _proxyLogQueue.splice(0, PROXY_PER_TICK);
    for (let i = 0; i < batch.length; i++) {
        const item = batch[i];
        try {
            fetch('http://localhost:8099/tizentube/log', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ entry: item.entry }),
            }).catch(function () { });
        } catch (_) { }
    }
    if (_proxyLogQueue.length) scheduleProxyLogFlush();
}

function scheduleProxyLogFlush() {
    if (_proxyLogTimer) return;
    try {
        _proxyLogTimer = setTimeout(flushProxyLogQueue, PROXY_FLUSH_MS);
    } catch (_) {
        _proxyLogTimer = null;
    }
}

function queueProxyLog(item) {
    if (_proxyLogQueue.length >= MAX_PROXY_QUEUE) _proxyLogQueue.shift();
    _proxyLogQueue.push(item);
    scheduleProxyLogFlush();
}

function sendOne(entry) {
    // Only the standalone service keeps these lines; without it there is
    // nobody to send them to.
    if (window.location.hostname === 'localhost') {
        // Proxy path: page is served from localhost:8099 itself — same
        // origin, plain HTTP → plain HTTP, no restrictions.
        // Queued, not sent here. See the note on the queue above: a
        // request built on the caller's thread was costing this TV
        // 180-300ms, inside the response processing that asked for it.
        queueProxyLog({ entry: entry });
        return true;
    }
    if (window.__ttStandalone === true) {
        // CDP-injection path (injector.js): page is real
        // https://youtube.com — a fetch to http://localhost:8099 from
        // here is cross-origin *and* HTTPS-page-to-HTTP-target, which
        // Cobalt blocks as mixed content (confirmed on-device: entries
        // never arrived). Queue instead; injector.js drains this over
        // the same CDP connection already open for injection.
        pushToQueue(entry);
        return true;
    }
    return false;
}

export function sendRemotePayload(_url, entry) {
    if (!isRelayActive()) return false;

    const fullMessage = (entry && entry.message) || '';
    if (fullMessage.length <= MAX_MSG_CHUNK) return sendOne(entry);

    const totalParts = Math.ceil(fullMessage.length / MAX_MSG_CHUNK);
    let anySent = false;
    for (let i = 0; i < totalParts; i++) {
        const chunkMsg = `[${i + 1}/${totalParts}] ` + fullMessage.slice(i * MAX_MSG_CHUNK, (i + 1) * MAX_MSG_CHUNK);
        const chunkedEntry = Object.assign({}, entry, {
            message: chunkMsg,
            _formatted: buildFormatted(entry, chunkMsg),
        });
        if (sendOne(chunkedEntry)) anySent = true;
    }
    return anySent;
}

// ── Install ───────────────────────────────────────────────────────────────────

function install() {
    if (window.__ttLogServerInstalled) return;
    window.__ttLogServerInstalled = true;

    if (!Array.isArray(window.__ttFileOnlyLogs)) window.__ttFileOnlyLogs = [];
    const origPush = Array.prototype.push;
    const arr = window.__ttFileOnlyLogs;
    arr.push = function (...args) {
        const result = origPush.apply(this, args);
        if (!isRelayActive()) return result;
        for (const line of args) {
            try {
                const raw = String(line);
                const m = raw.match(/^\[([^\]]+)\] \[TT_ADBLOCK_FILE\] (\S+) ([\s\S]*)$/);
                let entry;
                if (m) {
                    const ts      = m[1];
                    const label   = m[2];
                    const payload = (() => { try { return JSON.parse(m[3]); } catch { return m[3]; } })();
                    const payloadStr = typeof payload === 'object' ? JSON.stringify(payload) : String(payload);
                    entry = {
                        ts,
                        level:      'INFO',
                        label,
                        payload,
                        _formatted: `[${ts}] [INFO] [TizenTube] ${label} ${payloadStr}`,
                        context:    'TizenTube',
                        message:    `${label} ${payloadStr}`,
                        data:       payload,
                    };
                } else {
                    const ts = new Date().toISOString();
                    entry = {
                        ts,
                        level:      'INFO',
                        label:      'raw',
                        payload:    raw,
                        _formatted: `[${ts}] [INFO] [TizenTube] ${raw}`,
                        context:    'TizenTube',
                        message:    raw,
                    };
                }
                // Routed through sendRemotePayload (not pushToQueue directly)
                // so long file-only entries (e.g. parse.error stack traces)
                // get the same chunked-send treatment as everything else —
                // split into multiple sent parts instead of lost entirely.
                sendRemotePayload(null, entry);
            } catch (_) {}
        }
        return result;
    };
}

install();

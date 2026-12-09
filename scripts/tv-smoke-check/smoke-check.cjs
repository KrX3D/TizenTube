#!/usr/bin/env node
'use strict';
// Smoke check for a TV running TizenTube standalone, over the remote access
// page (port 8098; Settings > Remote Access on the TV). Reads status and logs,
// and with "Allow running code" on also reads the version and startup check,
// opens Home, Subscriptions and Library, and (only with --play) plays a video.
//
// It never changes settings or the account. Opening pages moves the TV's UI,
// and --play adds the video to the watch history, so it is opt-in.
//
// Usage:
//   node scripts/tv-smoke-check/smoke-check.cjs --tv 192.168.70.115=1234 --tv 192.168.70.169=5678
//     [--expect 1.31.930]   version to expect (default: latest on npm, skipped when offline)
//     [--play <videoId>]    also start this video and check that it plays
//     [--no-pages]          do not open pages
//     [--port 8098]
//
// Exit code 0 when nothing failed, 1 when a check failed, 2 on bad arguments.
// One wrong PIN costs one of the 10 tries before the TV locks this PC out for
// 10 minutes, so a 401 stops that TV at once and is never retried.

const http = require('http');
const https = require('https');

const PAGES = [
    { name: 'Home', browseId: 'FEtopics', homeHash: true },
    { name: 'Subscriptions', browseId: 'FEsubscriptions' },
    { name: 'Library', browseId: 'FElibrary' }
];
const PAGE_TIMEOUT_MS = 20000;
const PLAY_TIMEOUT_MS = 45000;
const POLL_MS = 1000;

function usage(msg) {
    if (msg) process.stderr.write(msg + '\n\n');
    process.stderr.write('Usage: node smoke-check.cjs --tv <ip>=<pin> [--tv <ip>=<pin>] [--expect <version>] [--play <videoId>] [--no-pages] [--port 8098]\n');
    process.exit(2);
}

function parseArgs(argv) {
    const opts = { tvs: [], expect: null, play: null, pages: true, port: 8098 };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const next = () => { if (i + 1 >= argv.length) usage(a + ' needs a value'); return argv[++i]; };
        if (a === '--tv') {
            const m = /^([^=\s]+)=(\d{8})$/.exec(next());
            if (!m) usage('--tv wants <ip>=<8-digit pin>');
            opts.tvs.push({ host: m[1], pin: m[2] });
        } else if (a === '--expect') opts.expect = next();
        else if (a === '--play') {
            opts.play = next();
            if (!/^[\w-]{11}$/.test(opts.play)) usage('--play wants an 11-character video id');
        } else if (a === '--no-pages') opts.pages = false;
        else if (a === '--port') opts.port = Number(next()) || usage('--port wants a number');
        else if (a === '-h' || a === '--help') usage();
        else usage('Unknown argument: ' + a);
    }
    if (!opts.tvs.length) usage('At least one --tv is needed.');
    return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function request(tv, port, method, path, body, timeoutMs) {
    return new Promise((resolve, reject) => {
        const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
        const req = http.request({
            host: tv.host, port, method, path,
            headers: Object.assign({ 'X-TT-Pin': tv.pin }, data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {})
        }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let json = null;
                try { json = JSON.parse(text); } catch (e) { }
                resolve({ status: res.statusCode, json, text });
            });
        });
        req.setTimeout(timeoutMs || 10000, () => req.destroy(new Error('timed out')));
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });
}

function npmLatest() {
    return new Promise((resolve) => {
        const req = https.get('https://registry.npmjs.org/@krx3d/tizentube2/latest', (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')).version || null); } catch (e) { resolve(null); }
            });
        });
        req.setTimeout(8000, () => req.destroy());
        req.on('error', () => resolve(null));
    });
}

class PinError extends Error { }

function makeClient(tv, port) {
    async function call(method, path, body, timeoutMs) {
        const r = await request(tv, port, method, path, body, timeoutMs);
        if (r.status === 401) throw new PinError('PIN wrong (each wrong PIN counts towards the 10-minute lockout)');
        if (r.status === 429) throw new PinError('this PC is locked out for 10 minutes after wrong PINs');
        if (r.status === 423) throw new PinError('remote access is locked after 30 wrong PINs; make a New PIN on the TV');
        if (r.status === 403) throw new PinError('refused: --tv must be the TV\'s own IP address (Host check)');
        return r;
    }
    // Runs code in the YouTube page. Returns the parsed value, or throws.
    async function evaluate(code) {
        const r = await call('POST', '/api/eval', { code }, 40000);
        if (r.status !== 200) throw new Error((r.json && r.json.error) || ('HTTP ' + r.status));
        if (r.json && r.json.error) throw new Error(r.json.error);
        const v = r.json && r.json.value;
        if (v === undefined || v === 'undefined') return undefined;
        try { return JSON.parse(v); } catch (e) { return v; }
    }
    return { call, evaluate };
}

// In-page snippets. Plain ES5: the 5.5 TV's page engine is old.
const RESOLVE = 'function(cmd){ var y = window._yttv; for (var k in y) { if (y[k] && y[k].instance && y[k].instance.resolveCommand) { y[k].instance.resolveCommand(cmd); return true; } } return false; }';
const navigateCode = (cmd) => '(' + RESOLVE + ')(' + JSON.stringify(cmd) + ')';
const PAGE_STATE = '({ hash: location.hash, page: window.__ttLastDetectedPage || null,'
    + ' tiles: document.querySelectorAll("ytlr-tile-renderer").length })';
const VIDEO_STATE = '(function(){ var v = document.querySelector("video"); return { hash: location.hash,'
    + ' has: !!v, paused: v ? v.paused : null, t: v ? v.currentTime : null, ready: v ? v.readyState : null,'
    + ' w: v ? v.videoWidth : null, h: v ? v.videoHeight : null, src: !!(v && (v.currentSrc || v.src)) }; })()';

async function checkTv(tv, opts, expected) {
    const results = [];
    const add = (name, status, detail) => results.push({ name, status, detail: detail || '' });
    const client = makeClient(tv, opts.port);

    try {
        // 1. Status
        let status;
        try {
            status = await client.call('GET', '/api/status');
        } catch (e) {
            if (e instanceof PinError) throw e;
            add('reachable', 'FAIL', e.message + ' (is Remote Access on and the TV awake?)');
            return results;
        }
        if (status.status !== 200 || !status.json) {
            add('reachable', 'FAIL', 'HTTP ' + status.status);
            return results;
        }
        const st = status.json;
        const h = st.health || {};
        add('reachable', 'PASS', 'service up ' + fmtUptime(h.uptimeSec) + ', rss ' + h.rssMB + ' MB, handles ' + h.handles + ', listening ' + JSON.stringify(h.listening));

        // 2. Logs before the check
        const logs = await client.call('GET', '/api/logs?since=0');
        const lines = (logs.json && logs.json.lines) || [];
        const startId = (logs.json && logs.json.next) || 0;
        const errors = lines.filter((l) => l.level === 'ERROR');
        add('log errors (buffer)', errors.length ? 'WARN' : 'PASS',
            lines.length + ' lines, ' + errors.length + ' ERROR' + (errors.length ? ': ' + shorten(errors[errors.length - 1].message) : ''));

        const canEval = st.evalEnabled && st.pageReachable;
        if (!canEval) {
            const why = !st.evalEnabled ? 'Allow running code is off on the TV' : 'YouTube page not reachable (proxy path, or TizenTube closed)';
            const logVersion = versionFromLogs(lines);
            if (logVersion) compareVersion(add, logVersion + ' (from log)', logVersion, expected);
            else add('version', 'SKIP', why);
            ['startup check', 'pages', 'playback'].forEach((n) => add(n, 'SKIP', why));
            return results;
        }

        // 3. Version
        const version = await client.evaluate('window.__ttVersion || null');
        const logVersion = versionFromLogs(lines);
        if (version) compareVersion(add, version, version, expected);
        else if (logVersion) compareVersion(add, logVersion + ' (from log; page predates __ttVersion)', logVersion, expected);
        else add('version', 'WARN', 'not exposed by the page and not in the log');

        // 4. Startup check (internalsCheck.js)
        const internals = await client.evaluate('window.__ttInternals || null');
        if (!internals) add('startup check', 'SKIP', 'no result yet (runs ~10 s after start; older releases do not expose it)');
        else if (internals.disabled) add('startup check', 'SKIP', 'turned off in settings');
        else {
            ['boot', 'player'].forEach((phase) => {
                const missing = internals[phase];
                if (!missing) add('startup check: ' + phase, 'SKIP', phase === 'player' ? 'no video played yet' : 'not run yet');
                else if (missing.length) add('startup check: ' + phase, 'FAIL', 'missing: ' + missing.join(', '));
                else add('startup check: ' + phase, 'PASS', 'nothing missing');
            });
        }

        // 5. Main pages
        const before = await client.evaluate(PAGE_STATE);
        if (opts.pages) {
            for (const page of PAGES) await checkPage(client, page, add);
        } else add('pages', 'SKIP', '--no-pages');

        // 6. Playback
        if (opts.play) await checkPlayback(client, opts.play, add);
        else {
            const v = await client.evaluate(VIDEO_STATE);
            add('playback', 'SKIP', v && v.has && !v.paused && v.src ? 'a video is playing right now (' + v.w + 'x' + v.h + '); use --play <videoId> to test' : 'use --play <videoId> to test');
        }

        if (opts.pages || opts.play) {
            // Leave the TV on Home, where a launch would put it.
            await client.evaluate(navigateCode({ browseEndpoint: { browseId: 'FEtopics' } })).catch(() => { });
            if (before && before.hash && before.hash.indexOf('#/watch') === 0) add('note', 'INFO', 'a video was open before the check; the TV is on Home now');
        }

        // 7. Errors logged during the check
        const after = await client.call('GET', '/api/logs?since=' + startId);
        const newErrors = ((after.json && after.json.lines) || []).filter((l) => l.level === 'ERROR');
        add('log errors (during check)', newErrors.length ? 'FAIL' : 'PASS',
            newErrors.length ? newErrors.length + ': ' + newErrors.map((l) => shorten(l.message)).join(' | ') : 'none');
    } catch (e) {
        if (e instanceof PinError) add('auth', 'FAIL', e.message);
        else add('error', 'FAIL', e && e.message || String(e));
    }
    return results;
}

async function checkPage(client, page, add) {
    const ok = await client.evaluate(navigateCode({ browseEndpoint: { browseId: page.browseId } }));
    if (ok !== true) { add('page: ' + page.name, 'FAIL', 'resolveCommand not found in the page'); return; }
    const started = Date.now();
    let s = null;
    while (Date.now() - started < PAGE_TIMEOUT_MS) {
        await sleep(POLL_MS);
        s = await client.evaluate(PAGE_STATE);
        const onPage = s && (s.hash.indexOf(page.browseId) !== -1 || (page.homeHash && (s.hash === '' || s.hash === '#/')));
        if (onPage && s.tiles > 0) {
            add('page: ' + page.name, 'PASS', s.tiles + ' tiles in ' + ((Date.now() - started) / 1000).toFixed(1) + ' s');
            return;
        }
    }
    add('page: ' + page.name, 'FAIL', 'no tiles within ' + PAGE_TIMEOUT_MS / 1000 + ' s (hash ' + (s && s.hash) + ', tiles ' + (s && s.tiles) + ')');
}

async function checkPlayback(client, videoId, add) {
    const ok = await client.evaluate(navigateCode({ watchEndpoint: { videoId } }));
    if (ok !== true) { add('playback', 'FAIL', 'resolveCommand not found in the page'); return; }
    const started = Date.now();
    let last = null;
    let s = null;
    while (Date.now() - started < PLAY_TIMEOUT_MS) {
        await sleep(POLL_MS * 2);
        s = await client.evaluate(VIDEO_STATE);
        // Playing means time moves on its own between two reads, not just
        // paused === false: a stalled element reports that too.
        if (s && s.has && s.src && !s.paused && last && s.t > last.t + 0.5 && s.hash.indexOf('#/watch') === 0) {
            add('playback', 'PASS', videoId + ' playing at ' + s.w + 'x' + s.h + ' after ' + ((Date.now() - started) / 1000).toFixed(1) + ' s (ads included)');
            return;
        }
        last = s;
    }
    add('playback', 'FAIL', videoId + ' did not play within ' + PLAY_TIMEOUT_MS / 1000 + ' s (' + JSON.stringify(s) + ')');
}

function versionFromLogs(lines) {
    for (let i = lines.length - 1; i >= 0; i--) {
        // "userscript 1.31.930 kept at ..." or "userscript resolved to 1.31.930 ..."
        const m = /userscript (?:resolved to )?(\d+\.\d+\.\d+)/.exec(lines[i].message || '');
        if (m) return m[1];
    }
    return null;
}

function compareVersion(add, label, version, expected) {
    if (!expected) add('version', 'INFO', label + ' (nothing to compare: npm not reachable and no --expect)');
    else if (version === expected) add('version', 'PASS', label);
    else add('version', 'FAIL', label + ', expected ' + expected);
}

function fmtUptime(sec) {
    if (typeof sec !== 'number') return '?';
    if (sec < 120) return sec + ' s';
    if (sec < 7200) return Math.round(sec / 60) + ' min';
    return (sec / 3600).toFixed(1) + ' h';
}

function shorten(s) {
    s = String(s || '').replace(/\s+/g, ' ');
    return s.length > 160 ? s.slice(0, 160) + ' …' : s;
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    const expected = opts.expect || await npmLatest();
    let failed = false;
    // One TV after the other: the checks move each TV's UI, and the output
    // stays readable.
    for (const tv of opts.tvs) {
        process.stdout.write('\n== ' + tv.host + ' ==\n');
        const results = await checkTv(tv, opts, expected);
        for (const r of results) {
            process.stdout.write('  ' + r.status.padEnd(5) + ' ' + r.name.padEnd(26) + ' ' + r.detail + '\n');
            if (r.status === 'FAIL') failed = true;
        }
    }
    process.stdout.write('\n' + (failed ? 'FAILED' : 'OK') + '\n');
    process.exit(failed ? 1 : 0);
}

main().catch((e) => {
    process.stderr.write(String(e && e.stack || e) + '\n');
    process.exit(1);
});

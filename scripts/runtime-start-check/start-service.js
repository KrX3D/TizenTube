// Starts the built standalone service (standalone/service/dist/index.js) the
// way the TV does, then asks its remote access page for /api/status.
//
// Run with the old Node the TV has (4.4.3 for Tizen 5.5, 12.16.3 for 6.5).
// The syntax check only compiles the bundle; this one runs it, so a missing
// runtime API (Buffer.from, TextDecoder, ...) fails here instead of on a TV.
//
// Plain ES5 on purpose: this file itself runs on Node 4.4.3.
//
// What is faked:
// - the install path: index.js takes the package id from __dirname
//   (/opt/usr/apps/<pkg>/...), so the bundle is copied under such a path in a
//   temp directory, and HOME points at a temp home, so the store probe lands
//   in <HOME>/apps_rw/<pkg>/data like on a TV
// - tizen.application, with only what the service calls at startup
// - tt-remote-access.json with remote access on and a known PIN, so the
//   service opens port 8098 by itself
//
// Fails on: a throw while loading the bundle, no answer on 8098, a bad
// /api/status answer, or an ERROR log line that names a JS error (TypeError,
// ReferenceError, "is not a function", ...). Network errors (no SDB, no CDN)
// are expected here and do not fail it.
//
// Usage: node start-service.js <standalone/service/dist> <platform version>
//        (platform version: what tizen.systeminfo reports, e.g. 5.5 or 6.5)

'use strict';

var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var crypto = require('crypto');

var PKG = 'krx3dTtSt1';
var APP_ID = PKG + '.TizenTubeStandalone';
var PIN = '13572468';
var REMOTE_PORT = 8098;
var DEADLINE_MS = 30000;
// After both ports are up: time for the async startup work (DNS watch, CDN and
// SDB attempts, timers) to run and log before the logs are read.
var SETTLE_MS = 8000;

var distDir = path.resolve(process.argv[2] || 'standalone/service/dist');
var platformVersion = process.argv[3] || '5.5';

function fail(message) {
    // bootstrap.js parks its lines here until the bundle has loaded.
    (global.__ttPendingServiceLogs || []).forEach(function (l) { console.error('  [' + l.level + '] ' + l.context + ': ' + l.message); });
    console.error('FAIL: ' + message);
    process.exit(1);
}

function mkdirp(dir) {
    var parts = dir.split('/');
    var built = '';
    for (var i = 0; i < parts.length; i++) {
        if (!parts[i]) continue;
        built += '/' + parts[i];
        try { fs.mkdirSync(built); } catch (e) { }
    }
}

function copy(from, to) {
    fs.writeFileSync(to, fs.readFileSync(from), { mode: 0o600, flag: 'wx' });
}

function lanAddress() {
    var ifaces = os.networkInterfaces();
    var names = Object.keys(ifaces);
    for (var i = 0; i < names.length; i++) {
        var list = ifaces[names[i]] || [];
        for (var j = 0; j < list.length; j++) {
            var a = list[j];
            if ((a.family === 'IPv4' || a.family === 4) && !a.internal) return a.address;
        }
    }
    return null;
}

function get(host, pathname, done) {
    var req = http.request({
        host: host,
        port: REMOTE_PORT,
        path: pathname,
        method: 'GET',
        headers: { 'Host': host + ':' + REMOTE_PORT, 'X-TT-Pin': PIN }
    }, function (res) {
        var chunks = [];
        res.on('data', function (c) { chunks.push(c); });
        res.on('end', function () { done(null, res.statusCode, Buffer.concat(chunks).toString('utf8')); });
    });
    req.on('error', function (err) { done(err); });
    req.setTimeout(5000, function () { req.abort(); });
    req.end();
}

// ── Fake TV layout ──────────────────────────────────────────────────────────

// Node 4.4.3 has no fs.mkdtempSync, so: a random name, private to this user, and
// mkdirSync throws if it already exists.
var root = path.join(os.tmpdir(), 'tt-start-' + crypto.randomBytes(16).toString('hex'));
fs.mkdirSync(root, 0o700);
var appDist = path.join(root, 'opt/usr/apps', PKG, 'res/wgt/service/dist');
var home = path.join(root, 'home');
var dataDir = path.join(home, 'apps_rw', PKG, 'data');
mkdirp(appDist);
mkdirp(dataDir);
copy(path.join(distDir, 'index.js'), path.join(appDist, 'index.js'));
copy(path.join(distDir, 'bundle.js'), path.join(appDist, 'bundle.js'));
fs.writeFileSync(path.join(dataDir, 'tt-remote-access.json'), JSON.stringify({ enabled: true, pin: PIN, locked: false }), { mode: 0o600, flag: 'wx' });
process.env.HOME = home;

var appInfo = { id: APP_ID, packageId: PKG, version: '0.0.0', name: 'TizenTube Standalone' };
global.tizen = {
    application: {
        getAppInfo: function () { return appInfo; },
        getCurrentApplication: function () {
            return {
                appInfo: appInfo,
                getRequestedAppControl: function () { return { appControl: { operation: 'http://tizen.org/appcontrol/operation/default', data: [] } }; },
                exit: function () { }
            };
        },
        getAppsContext: function (ok) { ok([]); },
        launchAppControl: function (ctrl, id, ok, err) { if (err) err(new Error('not on a TV')); }
    },
    systeminfo: {
        getCapability: function (key) {
            if (key === 'http://tizen.org/feature/platform.version') return platformVersion;
            throw new Error('getCapability(' + key + ') not faked in start-service.js');
        }
    },
    ApplicationControl: function () { },
    ApplicationControlData: function (key, value) { this.key = key; this.value = value; }
};

// ── Start ───────────────────────────────────────────────────────────────────

console.log('node ' + process.version + ', Tizen ' + platformVersion + ', app at ' + appDist);
var app;
try {
    app = require(path.join(appDist, 'index.js'));
} catch (err) {
    fail('require(index.js) threw: ' + (err && err.stack || err));
}
// bootstrap.js catches a throw from bundle.js and only logs it; the lines stay
// parked when the bundle never got as far as the remote access buffer.
(global.__ttPendingServiceLogs || []).forEach(function (l) {
    if (l.level === 'ERROR') fail('bundle.js did not load (see above)');
});
['onStart', 'onRequest', 'onStop'].forEach(function (name) {
    if (typeof app[name] !== 'function') fail('index.js does not export ' + name);
});
try { app.onStart(); app.onRequest(); } catch (err) {
    fail('lifecycle handler threw: ' + (err && err.stack || err));
}

var host = lanAddress();
if (!host) fail('no non-internal IPv4 address; the remote access page only answers on one');

var JS_ERROR = /TypeError|ReferenceError|SyntaxError|RangeError|is not a function|is not defined|is not a constructor|Cannot read propert|FAILED/;

function checkLogs(status) {
    get(host, '/api/logs?since=0', function (err, code, body) {
        if (err || code !== 200) fail('/api/logs: ' + (err ? err.message : 'HTTP ' + code + ' ' + body));
        var lines;
        try { lines = JSON.parse(body).lines; } catch (e) { fail('/api/logs is not JSON: ' + body.slice(0, 200)); }
        var bad = [];
        lines.forEach(function (l) {
            console.log('  [' + l.level + '] ' + l.context + ': ' + String(l.message).slice(0, 300));
            if (l.level === 'ERROR' && JS_ERROR.test(l.message)) bad.push(l.message);
        });
        if (!lines.length) fail('/api/logs returned no lines');
        if (bad.length) fail(bad.length + ' ERROR line(s) with a JS error:\n' + bad.join('\n---\n'));
        console.log('OK: /api/status ' + JSON.stringify(status));
        process.exit(0);
    });
}

var startedAt = Date.now();
(function poll() {
    get(host, '/api/status', function (err, code, body) {
        if (err || code !== 200) {
            if (Date.now() - startedAt > DEADLINE_MS) fail('/api/status did not answer in ' + (DEADLINE_MS / 1000) + ' s: ' + (err ? err.message : 'HTTP ' + code + ' ' + body));
            return setTimeout(poll, 500);
        }
        var status;
        try { status = JSON.parse(body); } catch (e) { fail('/api/status is not JSON: ' + body.slice(0, 200)); }
        var h = status.health;
        if (!h || h.error) fail('/api/status has no health: ' + body);
        if (h.listening !== true) {
            // 8099 listens a moment after 8098 opens.
            if (Date.now() - startedAt > DEADLINE_MS) fail('proxy on 8099 never listened: ' + body);
            return setTimeout(poll, 500);
        }
        setTimeout(function () { checkLogs(status); }, SETTLE_MS);
    });
})();

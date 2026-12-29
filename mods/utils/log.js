import { configRead } from '../config.js';
import { sendSyslog } from './syslog.js';
import { isCategoryEnabled, applyVerbosity } from './logCategories.js';

// Structured logging shared by every module: the file log, syslog, the remote
// access page and, for appendVisibleLog, the on-screen console.

/** Whether anything is recording log lines right now. */
export function isLogSinkEnabled() {
  return configRead('enableDebugConsole')
    || configRead('enableDebugLogging')
    || configRead('syslogEnabled')
    // The remote access page (standalone, port 8098) open in a browser.
    || window.__ttRemoteViewer === true;
}

export function appendFileOnlyLog(label, payload) {
  // Categories only ever come into play while something is actually consuming
  // logs. The sinks are the visual console (which reads __ttFileOnlyLogs for
  // its downloadable file), background logging, syslog and the remote access
  // page —
  // with none of them on, nothing is recorded at all and the category list is
  // irrelevant.
  if (!isLogSinkEnabled()) return;
  // Filtering happens before the entry is built, so a disabled category costs
  // nothing — no JSON.stringify, no queue entry, and no work for
  // logServer.js's once-a-second in-page serialize.
  if (!isCategoryEnabled(label)) return;
  if (!Array.isArray(window.__ttFileOnlyLogs)) window.__ttFileOnlyLogs = [];
  let msg = '';
  try { msg = JSON.stringify(applyVerbosity(payload, label)); } catch { msg = String(payload); }
  // syslog taps the same choke point rather than logServer.js's array hook, so
  // the two outputs stay fully independent — either can be on without the
  // other, and a dead syslog target cannot stop the remote access relay. Sent
  // after the verbosity pass so both outputs carry the same text.
  try { sendSyslog({ ts: new Date().toISOString(), level: 'INFO', context: 'TizenTube', label, message: `${label} ${msg}` }); } catch (_) { }
  // No longer truncated here — logServer.js's sendRemotePayload now splits
  // long messages into multiple sent parts instead of the previous cutoff
  // silently discarding everything past 500 chars. This array also feeds
  // the downloadable log file (downloadTizenTubeLogs()), which has no
  // reason to lose content either.
  window.__ttFileOnlyLogs.push(`[${new Date().toISOString()}] [TT_ADBLOCK_FILE] ${label} ${msg}`);
  if (window.__ttFileOnlyLogs.length > 5000) window.__ttFileOnlyLogs.shift();
}

const _shownOnScreen = new Set();

/**
 * A diagnostic the user is being asked to read, so it has to be readable.
 *
 * appendFileOnlyLog is exactly what its name says: it reaches the downloadable
 * file, the log server and syslog, and never the on-screen console. That is
 * right for the high-volume per-tile lines, and wrong for the handful of
 * one-shot "send me this line" diagnostics — reported after being asked to
 * look in the visual console for a line that could never appear there.
 *
 * So this writes to the file log as before and also goes through console.warn,
 * which visualConsole.js intercepts. Once per distinct message, because the
 * on-screen console is small and a repeated line would push the rest off it.
 */
export function appendVisibleLog(label, payload) {
  try {
    let msg = '';
    try { msg = JSON.stringify(payload); } catch { msg = String(payload); }
    const line = `[TizenTube] ${label} ${msg}`;
    // The screen holds one copy of a line and only so many of them.
    const blocked = _shownOnScreen.has(line) || _shownOnScreen.size >= 40;

    // Once the console is captured, console.warn already reaches the log file
    // and the log server, so writing a file copy here as well is what put
    // every one of these in the log twice. Where the line is not going to the
    // screen, the file copy is the only one there is.
    let captured = false;
    try { captured = window.__ttConsoleCaptured === true; } catch (_) { }
    if (!captured || blocked) appendFileOnlyLog(label, payload);

    if (blocked) return;
    _shownOnScreen.add(line);
    console.warn(line);
  } catch (_) { }
}

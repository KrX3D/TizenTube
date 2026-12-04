import { appendFileOnlyLog } from './hideWatched.js';

// Records the alert boxes YouTube puts among the rows of a page, e.g. the
// "this device is too old for YouTube" banner on Home. Nothing is removed.
//
// Seen on the Tizen 5.5 TV (2026-12-02, log line shelf.nonShelfRenderer): a
// Home section entry whose only key is alertWithActionsRenderer. That line
// names the key only, so what the banner said and what its buttons do was
// never known. This logs the whole renderer, once per distinct content per
// session; long lines arrive split into [1/n] parts.

const _seen = new Set();

export function logPageAlerts(shelves, pageName = null) {
  if (!Array.isArray(shelves)) return;
  for (let i = 0; i < shelves.length; i++) {
    try {
      const alert = shelves[i]?.alertWithActionsRenderer;
      if (!alert) continue;
      const json = JSON.stringify(alert);
      if (_seen.has(json)) continue;
      _seen.add(json);
      appendFileOnlyLog('pageAlert.seen', { pageName, index: i, of: shelves.length, alert });
    } catch (_) { }
  }
}

import { configRead } from '../config.js';
import { appendFileOnlyLog } from './hideWatched.js';

// Hides the alert banner YouTube puts at the top of Home, e.g. "this device
// will soon no longer be supported, get a newer one".
//
// Seen on the Tizen 5.5 TV (2026-12-02, log line shelf.nonShelfRenderer): a
// Home section entry whose only key is alertWithActionsRenderer, sitting
// among the ordinary shelfRenderer rows. Its text was not logged, so every
// alertWithActionsRenderer on Home is removed and its text is logged here.
// Other pages are left alone, in case YouTube uses the same renderer for
// something the user has to act on.

function text(t) {
  if (!t) return '';
  if (typeof t === 'string') return t;
  if (t.simpleText) return String(t.simpleText);
  if (t.content) return String(t.content);
  if (Array.isArray(t.runs)) return t.runs.map(r => r?.text || '').join('');
  return '';
}

function alertText(alert) {
  return [alert?.title, alert?.text, alert?.subtitle]
    .map(text).filter(Boolean).join(' | ');
}

export function filterHomeAlerts(shelves, pageName = null) {
  if (!Array.isArray(shelves) || pageName !== 'home' || !configRead('hideHomeAlerts')) return;
  for (let i = shelves.length - 1; i >= 0; i--) {
    try {
      const alert = shelves[i]?.alertWithActionsRenderer;
      if (!alert) continue;
      appendFileOnlyLog('homeAlert.removed', {
        text: alertText(alert).slice(0, 200),
        type: alert.type || null,
        keys: Object.keys(alert).slice(0, 10),
      });
      shelves.splice(i, 1);
    } catch (_) { }
  }
}

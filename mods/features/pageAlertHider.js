import { configRead } from '../config.js';
import { appendFileOnlyLog } from '../utils/log.js';

// Hides the alert boxes YouTube puts among the rows of a page, e.g. "Dieses
// Gerät unterstützt YouTube nicht mehr vollständig" with "Mehr erfahren" /
// "Schließen" on Home of the Tizen 5.5 TV (2026-12-02, again 2026-12-10).
//
// The entry is a section whose only key is alertWithActionsRenderer, so it is
// matched on that key, not on its text (which is translated). Runs after
// logPageAlerts, so pageAlert.seen still records what was hidden.

export function filterPageAlerts(shelves, pageName = null) {
  if (!Array.isArray(shelves) || !configRead('hidePageAlerts')) return;
  for (let i = shelves.length - 1; i >= 0; i--) {
    try {
      if (!shelves[i]?.alertWithActionsRenderer) continue;
      appendFileOnlyLog('pageAlert.removed', { pageName, index: i });
      shelves.splice(i, 1);
    } catch (_) { }
  }
}

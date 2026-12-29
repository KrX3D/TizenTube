import { configRead } from '../config.js';
import { appendFileOnlyLog } from '../utils/log.js';
import { shelfHeaderTitle } from './premiumShelfHider.js';

// Hides single rows on Home, picked in Settings (`hiddenHomeRows`).
//
// The rows are ordinary shelfRenderers. homeShelf.seen lines from the Tizen 5.5
// TV (2026-12-29) show nothing but the title to tell them apart, so they are
// matched on the full title, in German and English only. The German titles are
// from that log; the English ones are unconfirmed. The music entry is the
// exception: it covers every row with the YouTube Music icon in its header
// ("Empfohlene Musikvideos", "Popmusik", ...), the same in every language.
export const HOME_ROWS = [
  { id: 'recommended', titles: ['empfohlen', 'recommended'] },
  { id: 'moreRecommendations', titles: ['weitere empfehlungen', 'more recommendations'] },
  { id: 'newForYou', titles: ['neu für dich', 'new to you', 'new for you'] },
  { id: 'recentlyUploaded', titles: ['kürzlich hochgeladen', 'recently uploaded'] },
  { id: 'continueWatching', titles: ['weiter ansehen', 'continue watching'] },
  { id: 'recommendedShows', titles: ['empfohlene shows', 'recommended shows'] },
  { id: 'musicVideos', titles: ['empfohlene musikvideos', 'recommended music videos'], icon: 'YOUTUBE_MUSIC_FILLED' },
];

function headerIcon(shelve) {
  return shelve.shelfRenderer.headerRenderer?.shelfHeaderRenderer?.avatarLockup?.avatarLockupRenderer?.icon?.iconType;
}

function isHiddenRow(shelve, rows) {
  const title = shelfHeaderTitle(shelve).trim().toLowerCase();
  const icon = headerIcon(shelve);
  return rows.some(row => row.titles.indexOf(title) !== -1 || (!!row.icon && row.icon === icon));
}

// "Weitere Empfehlungen" is a grid: one row with the title, then rows of videos
// without any header. Those belong to the titled row above them.
function isHeaderlessVideoRow(shelve) {
  const shelf = shelve.shelfRenderer;
  if (shelf.headerRenderer || shelf.title) return false;
  const items = shelf.content?.horizontalListRenderer?.items;
  return Array.isArray(items) && items.some(item => item?.tileRenderer);
}

// A response left without rows can stop YouTube from loading more (seen with
// playlists), and hidden rows do fill whole responses: "Weitere Empfehlungen"
// always, the first ones after a refresh now and then. So one or two ordinary
// rows are held back from fuller responses and shown where one would be empty.
// They are held after all other filters ran, so they go in as they are.
const MAX_HELD = 2;
const MIN_ROWS_TO_HOLD = 3;
let _held = [];

function hiddenRows() {
  const hidden = configRead('hiddenHomeRows');
  return Array.isArray(hidden) ? HOME_ROWS.filter(row => hidden.indexOf(row.id) !== -1) : [];
}

export function hasRows(shelves) {
  return Array.isArray(shelves) && shelves.some(shelve => shelve?.shelfRenderer);
}

export function filterHomeRows(shelves, pageName = null) {
  if (pageName !== 'home' || !Array.isArray(shelves)) return;
  const rows = hiddenRows();
  if (!rows.length) return;
  try {
    // The choice may have changed since a row was held.
    _held = _held.filter(shelve => !isHiddenRow(shelve, rows));
    const remove = [];
    let underHiddenRow = false;
    for (const shelve of shelves) {
      if (!shelve?.shelfRenderer) continue;
      if (!isHeaderlessVideoRow(shelve)) underHiddenRow = isHiddenRow(shelve, rows);
      if (underHiddenRow) remove.push(shelve);
    }
    if (!remove.length) return;

    // Nothing held yet, e.g. right after the app started: leave the last row.
    let kept = 0;
    if (!_held.length && !shelves.some(shelve => shelve?.shelfRenderer && remove.indexOf(shelve) === -1)) {
      kept = 1;
      remove.pop();
    }
    for (const shelve of remove) shelves.splice(shelves.indexOf(shelve), 1);
    appendFileOnlyLog('homeRow.removed', {
      pageName, count: remove.length, kept, title: remove.map(shelfHeaderTitle).filter(Boolean).join(', '),
    });
  } catch (err) {
    appendFileOnlyLog('homeRow.error', { msg: String(err?.message || err) });
  }
}

/** Last step for a Home response that came with rows: fill it, or hold one back. */
export function fillEmptyHomeResponse(shelves, pageName = null) {
  if (pageName !== 'home' || !hiddenRows().length) return;
  if (!hasRows(shelves)) {
    const row = _held.shift();
    if (row) shelves.push(row);
    appendFileOnlyLog('homeRow.filled', { pageName, title: row ? shelfHeaderTitle(row) : null, count: _held.length });
    return;
  }
  if (_held.length >= MAX_HELD) return;
  const usable = shelves.filter(shelve => shelve?.shelfRenderer && shelfHeaderTitle(shelve));
  if (usable.length < MIN_ROWS_TO_HOLD) return;
  // Not a row with untitled rows below it: those would end up under another.
  const row = usable[usable.length - 1];
  const next = shelves[shelves.indexOf(row) + 1];
  if (next?.shelfRenderer && isHeaderlessVideoRow(next)) return;
  shelves.splice(shelves.indexOf(row), 1);
  _held.push(row);
  appendFileOnlyLog('homeRow.held', { pageName, title: shelfHeaderTitle(row), count: _held.length });
}

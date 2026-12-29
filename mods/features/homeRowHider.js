import { configRead } from '../config.js';
import { appendFileOnlyLog } from '../utils/log.js';
import { shelfHeaderTitle } from './premiumShelfHider.js';

// Hides single rows on Home, picked in Settings (`hiddenHomeRows`).
//
// The rows are ordinary shelfRenderers. homeShelf.seen lines from the Tizen 5.5
// TV (2026-12-29) show nothing but the title to tell them apart, so they are
// matched on the full title, in German and English only. The German titles are
// from that log; the English ones are unconfirmed. The music videos row is the
// exception: its header has a YouTube Music icon, the same in every language.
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

export function filterHomeRows(shelves, pageName = null) {
  if (pageName !== 'home' || !Array.isArray(shelves)) return;
  const hidden = configRead('hiddenHomeRows');
  if (!Array.isArray(hidden) || hidden.length === 0) return;
  try {
    const rows = HOME_ROWS.filter(row => hidden.indexOf(row.id) !== -1);
    const remove = [];
    let underHiddenRow = false;
    for (const shelve of shelves) {
      if (!shelve?.shelfRenderer) continue;
      if (!isHeaderlessVideoRow(shelve)) underHiddenRow = isHiddenRow(shelve, rows);
      if (underHiddenRow) remove.push(shelve);
    }
    if (!remove.length) return;

    // A response left without rows can stop YouTube from loading more (seen
    // with playlists), and "Weitere Empfehlungen" fills whole responses in the
    // middle of Home. So the last row stays then; there it has no title.
    let kept = 0;
    if (!shelves.some(shelve => shelve?.shelfRenderer && remove.indexOf(shelve) === -1)) {
      remove.pop();
      kept = 1;
    }
    for (const shelve of remove) shelves.splice(shelves.indexOf(shelve), 1);
    appendFileOnlyLog('homeRow.removed', {
      pageName, count: remove.length, kept, title: remove.map(shelfHeaderTitle).filter(Boolean).join(', '),
    });
  } catch (err) {
    appendFileOnlyLog('homeRow.error', { msg: String(err?.message || err) });
  }
}

import { appendFileOnlyLog, isLogSinkEnabled } from '../utils/log.js';
import { isCategoryEnabled } from '../utils/logCategories.js';
import { getItemTitle, getItemVideoId, channelNameOf } from '../utils/tileItem.js';
import { collectAllText } from './shorts.js';
import { shelfHeaderTitle } from './premiumShelfHider.js';

// Records every row Home delivers (music, breaking news, promos, ...) with its
// name and whatever could identify it, to decide later which ones get a hide
// option. Nothing is removed. Runs before the shelf filters, so rows an option
// already hides are listed as well.
//
// Titles are localized, so the line also carries what does not depend on the
// language: renderer names, the header (icons, badges), browse ids, tile styles.

const LABEL = 'homeShelf.seen';
const MAX_DEPTH = 10;
const MAX_BROWSE_IDS = 12;
const SAMPLE_TILES = 3;

// Bulk without meaning for telling rows apart.
const HEADER_NOISE = ['trackingParams', 'clickTrackingParams', 'thumbnails'];

// Row id -> how often it came this session.
const _seen = new Map();

function shelfItems(renderer) {
  const content = renderer?.content || renderer;
  if (!content || typeof content !== 'object') return [];
  for (const key of Object.keys(content)) {
    const items = content[key]?.items || content[key]?.contents;
    if (Array.isArray(items)) return items;
  }
  return Array.isArray(content.items) ? content.items : [];
}

function collectBrowseIds(node, out = [], depth = 0) {
  if (!node || typeof node !== 'object' || depth > MAX_DEPTH || out.length >= MAX_BROWSE_IDS) return out;
  const id = node.browseEndpoint?.browseId;
  if (typeof id === 'string' && out.indexOf(id) === -1) out.push(id);
  for (const key of Object.keys(node)) {
    // Long press entries keep a copy of the whole video item there.
    if (key !== 'parameters') collectBrowseIds(node[key], out, depth + 1);
  }
  return out;
}

function tileKind(item) {
  const key = Object.keys(item || {})[0] || 'unknown';
  const tile = item?.tileRenderer;
  return tile ? [key, tile.contentType, tile.style].filter(Boolean).join('/') : key;
}

function describeShelf(shelve) {
  const type = Object.keys(shelve)[0] || 'unknown';
  const renderer = shelve[type];
  const items = shelfItems(renderer);
  const tileKinds = {};
  for (const item of items) {
    const kind = tileKind(item);
    tileKinds[kind] = (tileKinds[kind] || 0) + 1;
  }
  const info = {
    title: shelfHeaderTitle(shelve),
    type,
    keys: Object.keys(renderer || {}),
    header: renderer?.headerRenderer || renderer?.header || null,
    content: Object.keys(renderer?.content || {}),
    count: items.length,
    tileKinds,
    browseIds: collectBrowseIds(shelve),
    samples: items.slice(0, SAMPLE_TILES).map(item => ({
      videoId: getItemVideoId(item), title: getItemTitle(item), channel: channelNameOf(item),
    })),
  };
  // Promos and other special rows keep their text wherever they like.
  if (!info.title) info.texts = collectAllText(renderer?.headerRenderer || renderer)
    .filter(text => /\s/.test(text)).slice(0, 8).map(text => text.slice(0, 120));
  return info;
}

export function logHomeShelves(shelves, pageName = null) {
  if (pageName !== 'home' || !Array.isArray(shelves)) return;
  // Checked up front: a row marked as seen while nothing records would be
  // missing once logging is switched on.
  if (!isLogSinkEnabled() || !isCategoryEnabled(LABEL)) return;
  for (let i = 0; i < shelves.length; i++) {
    try {
      const shelve = shelves[i];
      if (!shelve || typeof shelve !== 'object') continue;
      const info = describeShelf(shelve);
      // In full once per row and session; the videos in it change on every refresh.
      // The unnamed rows are told apart by their text and tile kinds.
      const id = JSON.stringify([info.type, info.title || [info.texts, Object.keys(info.tileKinds)]]);
      const times = (_seen.get(id) || 0) + 1;
      _seen.set(id, times);
      if (times > 1) {
        // Short: what the row is made of is in its homeShelf.seen line.
        appendFileOnlyLog('homeShelf.repeat', {
          pageName, index: i, of: shelves.length, title: info.title, type: info.type, times,
        });
        continue;
      }
      const header = info.header && JSON.parse(JSON.stringify(info.header,
        (key, value) => (HEADER_NOISE.indexOf(key) === -1 ? value : undefined)));
      appendFileOnlyLog(LABEL, { pageName, index: i, of: shelves.length, ...info, header });
    } catch (err) {
      appendFileOnlyLog('homeShelf.error', { index: i, msg: String(err?.message || err) });
    }
  }
}

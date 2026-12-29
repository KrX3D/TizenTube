import { configChangeEmitter, configRead, configWrite } from '../config.js';
import { showToast } from '../ui/ytUI.js';
import { appendFileOnlyLog } from '../utils/log.js';
import { channelNameOf, getItemTitle } from '../utils/tileItem.js';
import { getLockup, lockupWatchEndpoint, setLockupTitle } from '../utils/lockupViewModel.js';
import { detectCurrentPage } from '../utils/page.js';
import { fetchUploader, handleFromUrl } from '../utils/uploaderLookup.js';
import { ensureAiList, isOnAiList } from './aiChannelList.js';
import { getShortInfo } from './shorts.js';
import { t } from 'i18next';

/**
 * aiChannelFilter.js — hide videos from channels on the AiSList blocklist, on
 * Home, in Search and in the suggestions under a video. Idea from upstream
 * #826. Next to keywordHider.js, which only sees what a title says.
 *
 * Suggestions name the channel's handle, so they are hidden while the response
 * is parsed. Home and Search tiles do not (checked 2026-12-29): their uploader
 * is looked up in the background, a request per video, and remembered. Such a
 * video is hidden from the next response on. Upstream holds the Home response
 * back for up to 1.5 s instead; here nothing waits. A tile found out late gets
 * a marker in its title, which shows on tiles that are not drawn yet.
 *
 * Playlist entries and the user's own queue are never touched.
 */

const PAGES = ['home', 'search', 'watch'];
const STORE_KEY = 'ytaf-ai-channels';
const MAX_VIDEOS = 1500;
const MAX_CHANNELS = 200;
const MAX_QUEUE = 150;
const CONCURRENCY = 3;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const MAX_LOGGED = 100;

// videos: videoId -> handle ('' when the channel has none).
// channels: handle -> name, for channels found on the list. Answers before the
// list is loaded, and is what the settings menu offers to show again.
let _store = null;

function store() {
  if (_store) return _store;
  let parsed = null;
  try { parsed = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (_) { }
  const isMap = value => value && typeof value === 'object' && !Array.isArray(value);
  _store = {
    videos: isMap(parsed?.videos) ? parsed.videos : {},
    channels: isMap(parsed?.channels) ? parsed.channels : {},
  };
  return _store;
}

function trim(map, max) {
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length - max; i++) delete map[keys[i]];
}

function save() {
  try {
    trim(store().videos, MAX_VIDEOS);
    trim(store().channels, MAX_CHANNELS);
    localStorage.setItem(STORE_KEY, JSON.stringify(store()));
  } catch (_) { }
}

// Not on every tile: a page finds several channels at once.
let _saveTimer = null;
function saveSoon() {
  if (!_saveTimer) _saveTimer = setTimeout(() => { _saveTimer = null; save(); }, 2000);
}

export function allowedAiChannels() {
  const stored = configRead('allowedAiChannels');
  return Array.isArray(stored) ? stored : [];
}

/** Show the channel although it is listed, or hide it again. Returns whether it is now shown. */
export function toggleAllowedAiChannel(handle) {
  const allowed = allowedAiChannels();
  const show = allowed.indexOf(handle) === -1;
  configWrite('allowedAiChannels', show ? allowed.concat([handle]) : allowed.filter(h => h !== handle));
  appendFileOnlyLog('aiChannel.allowed', { handle, show });
  return show;
}

/** Listed channels met so far, latest first, and every allowed one. */
export function knownAiChannels() {
  const { channels } = store();
  const handles = Object.keys(channels).reverse();
  for (const handle of allowedAiChannels()) if (handles.indexOf(handle) === -1) handles.push(handle);
  return handles.map(handle => ({ handle, name: channels[handle] || handle }));
}

function isAiChannel(handle, name) {
  if (!handle) return false;
  const { channels } = store();
  const known = Object.prototype.hasOwnProperty.call(channels, handle);
  const listed = isOnAiList(handle);
  if (listed === null) return known;
  if (listed && !known) {
    channels[handle] = String(name || handle).slice(0, 60);
    saveSoon();
  } else if (!listed && known) {
    // Taken off the list since.
    delete channels[handle];
    saveSoon();
  }
  return listed;
}

function watchEndpointOf(item) {
  return item?.tileRenderer?.onSelectCommand?.watchEndpoint || lockupWatchEndpoint(item);
}

function videoIdOf(item) {
  const id = item?.tileRenderer?.contentId || getLockup(item)?.contentId || watchEndpointOf(item)?.videoId;
  return VIDEO_ID.test(id || '') ? id : '';
}

function inPlaylist(item, videoId) {
  const playlistId = watchEndpointOf(item)?.playlistId;
  // A music video carries a radio made from itself, which is no playlist.
  return !!playlistId && playlistId !== 'RD' + videoId;
}

function shownHandle(item) {
  const runs = item?.tileRenderer?.metadata?.tileMetadataRenderer?.lines?.[0]
    ?.lineRenderer?.items?.[0]?.lineItemRenderer?.text?.runs;
  return handleFromUrl(runs?.[0]?.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl);
}

// ── Lookups ──────────────────────────────────────────────────────────────────

const _failed = new Set();
const _pending = new Map(); // videoId -> tiles waiting for the answer
let _queue = [];
let _running = 0;
let _batch = null;

function markTile(item) {
  const title = getItemTitle(item);
  const marker = t('general.aiMarker') + ' ';
  if (!title || title.indexOf(marker) === 0) return;
  if (getLockup(item)) setLockupTitle(item, marker + title);
  else if (item?.tileRenderer?.metadata?.tileMetadataRenderer?.title) {
    item.tileRenderer.metadata.tileMetadataRenderer.title.simpleText = marker + title;
  }
}

function finishBatch() {
  if (!_batch) return;
  appendFileOnlyLog('aiChannel.lookups', {
    looked: _batch.looked, failed: _batch.failed, listed: _batch.listed, dropped: _batch.dropped, ms: Date.now() - _batch.startedAt,
  });
  _batch = null;
  save();
}

function drop(videoIds) {
  for (const id of videoIds) _pending.delete(id);
  if (_batch) _batch.dropped += videoIds.length;
}

function next() {
  // A playing video needs the connection more; what is left is asked for when
  // it turns up again.
  if (_queue.length && detectCurrentPage() === 'watch') drop(_queue.splice(0));
  const id = _queue.shift();
  if (!id) {
    if (!_running) finishBatch();
    return;
  }
  _running++;
  fetchUploader(id).then((uploader) => {
    const tiles = _pending.get(id) || [];
    _batch.looked++;
    if (!uploader) {
      _failed.add(id);
      _batch.failed++;
      return;
    }
    store().videos[id] = uploader.handle;
    if (!isAiChannel(uploader.handle, uploader.name) || allowedAiChannels().indexOf(uploader.handle) !== -1) return;
    _batch.listed++;
    tiles.forEach(markTile);
  }).catch(err => appendFileOnlyLog('aiChannel.error', { msg: String(err?.message || err) }))
    .then(() => {
      _pending.delete(id);
      _running--;
      next();
    });
}

function lookUp(wanted) {
  const fresh = [];
  for (const { id, item } of wanted) {
    if (_failed.has(id)) continue;
    if (_pending.has(id)) { _pending.get(id).push(item); continue; }
    _pending.set(id, [item]);
    fresh.push(id);
  }
  if (!fresh.length) return;
  if (!_batch) _batch = { looked: 0, failed: 0, listed: 0, dropped: 0, startedAt: Date.now() };
  // The latest response first: it is the page being looked at.
  _queue = fresh.concat(_queue);
  drop(_queue.splice(MAX_QUEUE));
  while (_running < CONCURRENCY && _queue.length) next();
}

// ── Filter ───────────────────────────────────────────────────────────────────

const _logged = new Set();

function logRemoved(handle, videoId, pageName) {
  const key = handle + ':' + videoId;
  if (_logged.has(key) || _logged.size >= MAX_LOGGED) return;
  _logged.add(key);
  appendFileOnlyLog('aiChannel.removed', { handle, videoId, pageName });
}

/** Drop videos of listed channels. */
export function filterAiChannels(items, pageName = null) {
  if (configRead('enableAiChannelFilter') !== true || PAGES.indexOf(pageName) === -1) return items;
  if (!Array.isArray(items) || !items.length) return items;
  ensureAiList();
  const allowed = allowedAiChannels();
  const shortsHidden = !configRead('enableShorts');
  const wanted = [];
  const kept = items.filter((item) => {
    const videoId = videoIdOf(item);
    if (!videoId || inPlaylist(item, videoId)) return true;
    const handle = shownHandle(item) || store().videos[videoId];
    if (handle === undefined) {
      // Shorts are removed by another filter then, so not worth a request.
      if (pageName !== 'watch' && !(shortsHidden && getShortInfo(item, { pageName }).isShort)) {
        wanted.push({ id: videoId, item });
      }
      return true;
    }
    if (!isAiChannel(handle, channelNameOf(item)) || allowed.indexOf(handle) !== -1) return true;
    logRemoved(handle, videoId, pageName);
    return false;
  });
  if (wanted.length) lookUp(wanted);
  return kept;
}

// Loaded before the first page needs it, and right away when switched on.
if (configRead('enableAiChannelFilter') === true) ensureAiList();
configChangeEmitter.addEventListener('configChange', (e) => {
  if (e.detail.key !== 'enableAiChannelFilter' || e.detail.value !== true) return;
  ensureAiList().then(ready => showToast('TizenTube', t(ready ? 'toasts.aiListReady' : 'toasts.aiListFailed')));
});

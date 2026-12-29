import { appendFileOnlyLog } from '../utils/log.js';

/**
 * aiChannelList.js — the AiSList blocklist (github.com/Override92/AiSList,
 * CC BY-NC 4.0): handles of channels that mainly post AI-generated videos.
 *
 * Downloaded by the TV and never bundled, because of its licence and because
 * it changes daily. It has about 95,000 entries (1.6 MB). A Set of them would
 * cost some 16 MB of heap, and searching the whole text for every channel on a
 * page is too slow on the 5.5 TV, so the entries are joined into one string
 * per first two letters and only that string is searched. Sorting them in is
 * done in slices, to keep the page responsive.
 */

const URL = 'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_blocklist.txt';
const CACHE_NAME = 'tizentube-aislist';
const FETCHED_KEY = 'ytaf-ai-list-fetched';
const REFRESH_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
// Keeps a refresh out of the way of the app's own start.
const REFRESH_DELAY_MS = 30 * 1000;
// Anything smaller is an error page or a cut-off download.
const MIN_CHARS = 500 * 1000;
const LINES_PER_SLICE = 2000;

let _groups = null; // first two letters -> "\n@handle\n@handle\n"
let _fetchedAt = 0;
let _nextTry = 0;
let _loading = null;

const groupOf = handle => handle.slice(1, 3);

/** Sorts the list's lines into groups, a slice at a time. */
function group(text) {
  const lines = text.toLowerCase().split('\n');
  const lists = new Map();
  let at = 0;
  return new Promise((resolve) => {
    const slice = () => {
      const end = Math.min(at + LINES_PER_SLICE, lines.length);
      for (; at < end; at++) {
        const handle = lines[at].trim();
        if (handle.charAt(0) !== '@') continue;
        const list = lists.get(groupOf(handle));
        if (list) list.push(handle);
        else lists.set(groupOf(handle), [handle]);
      }
      if (at < lines.length) { setTimeout(slice, 0); return; }
      const groups = new Map();
      lists.forEach((list, key) => groups.set(key, '\n' + list.join('\n') + '\n'));
      resolve(groups);
    };
    slice();
  });
}

function use(text, fetchedAt, source, startedAt) {
  if (text.length < MIN_CHARS || text.charAt(0) !== '!') {
    return Promise.reject(new Error('not the list: ' + text.length + ' chars'));
  }
  const loadedAt = Date.now();
  return group(text).then((groups) => {
    _groups = groups;
    _fetchedAt = fetchedAt;
    appendFileOnlyLog('aiChannel.list', {
      source, chars: text.length, loadMs: loadedAt - startedAt, prepareMs: Date.now() - loadedAt,
      ageHours: Math.round((Date.now() - fetchedAt) / 360000) / 10,
    });
  });
}

function openCache() {
  // Not every TV browser has Cache Storage; then the list is fetched per start.
  return typeof caches === 'undefined' ? Promise.reject(new Error('no Cache Storage')) : caches.open(CACHE_NAME);
}

function loadKept() {
  const startedAt = Date.now();
  return openCache()
    .then(cache => cache.match(URL))
    .then(kept => (kept ? kept.text() : null))
    .then(text => (text ? use(text, Number(localStorage.getItem(FETCHED_KEY)) || 0, 'kept', startedAt) : null))
    .catch(err => appendFileOnlyLog('aiChannel.list.noCache', { msg: String(err?.message || err) }));
}

function download() {
  const startedAt = Date.now();
  _nextTry = startedAt + RETRY_MS;
  return fetch(URL, { credentials: 'omit' })
    .then((res) => {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    })
    .then(text => use(text, Date.now(), 'download', startedAt)
      .then(openCache)
      .then(cache => cache.put(URL, new Response(text)))
      .then(() => localStorage.setItem(FETCHED_KEY, String(_fetchedAt)))
      .catch((err) => {
        if (!_groups) throw err;
        appendFileOnlyLog('aiChannel.list.noCache', { msg: String(err?.message || err) });
      }))
    // The previous copy, if any, stays in use.
    .catch(err => appendFileOnlyLog('aiChannel.list.failed', { msg: String(err?.message || err), kept: !!_groups }));
}

function isStale() {
  const age = Date.now() - _fetchedAt;
  return age > REFRESH_MS || age < 0;
}

/**
 * Makes sure the list is there and not older than a day. Cheap to call often.
 * Resolves to whether there is a list to use.
 */
export function ensureAiList() {
  if (_loading) return _loading;
  if (_groups && !isStale()) return Promise.resolve(true);
  if (Date.now() < _nextTry) return Promise.resolve(!!_groups);
  const done = () => { _loading = null; return !!_groups; };
  if (_groups) {
    // Usable meanwhile, so nobody waits for the refresh.
    _nextTry = Date.now() + RETRY_MS;
    setTimeout(download, REFRESH_DELAY_MS);
    return Promise.resolve(true);
  }
  _loading = loadKept().then(() => (_groups ? null : download())).then(done);
  return _loading;
}

/** true or false, or null while there is no list to ask. */
export function isOnAiList(handle) {
  if (!_groups) return null;
  const entries = _groups.get(groupOf(handle));
  return !!entries && entries.indexOf('\n' + handle + '\n') !== -1;
}

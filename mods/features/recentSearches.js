import { configRead } from '../config.js';
import { showModal, buttonItem, overlayPanelItemListRenderer, overlayMessageRenderer } from '../ui/ytUI.js';
import { appendFileOnlyLog } from './hideWatched.js';
import { t } from 'i18next';

/**
 * recentSearches.js — remembers what was searched on this TV and runs it again
 * from a list, instead of typing it on the on-screen keyboard. Ported from
 * upstream reisxd/TizenTube#782 (enableRecentSearches, default on).
 *
 * Queries are taken from the search requests the client sends
 * (/youtubei/v1/search with a "query" in the body), so typed, voice and
 * suggestion searches are all caught; continuation requests carry no query and
 * are ignored. Kept only in localStorage `ytaf-recent-searches`.
 *
 * The list opens from Settings > Navigation > Recent Searches. Upstream uses
 * the yellow key; here yellow toggles the debug console and blue opens the
 * speed settings, so there is no key binding.
 */

const STORE_KEY = 'ytaf-recent-searches';
const MAX_ITEMS = 20;
const SEARCH_PATH = '/youtubei/v1/search';

export function getRecentSearches() {
  try {
    const list = JSON.parse(window.localStorage.getItem(STORE_KEY) || '[]');
    return Array.isArray(list) ? list.filter((q) => typeof q === 'string' && q) : [];
  } catch (_) {
    return [];
  }
}

function setRecentSearches(list) {
  try { window.localStorage.setItem(STORE_KEY, JSON.stringify(list.slice(0, MAX_ITEMS))); } catch (_) { }
}

/** Puts a query at the top of the list; a case-insensitive duplicate moves up. */
export function rememberSearch(query) {
  if (typeof query !== 'string' || !configRead('enableRecentSearches')) return;
  const q = query.replace(/\s+/g, ' ').trim();
  if (!q) return;
  const key = q.toLowerCase();
  const list = getRecentSearches().filter((x) => x.toLowerCase() !== key);
  list.unshift(q);
  setRecentSearches(list);
  appendFileOnlyLog('recentSearches.remembered', { count: Math.min(list.length, MAX_ITEMS) });
}

export function clearRecentSearches() {
  setRecentSearches([]);
}

function queryFromBody(url, body) {
  if (typeof url !== 'string' || url.indexOf(SEARCH_PATH) === -1 || typeof body !== 'string') return null;
  try {
    const data = JSON.parse(body);
    return data && typeof data.query === 'string' ? data.query : null;
  } catch (_) {
    return null;
  }
}

// Capture: XMLHttpRequest and fetch. Both wrappers call through unchanged.
if (!window.__ttRecentSearchesInit) {
  window.__ttRecentSearchesInit = true;

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__ttUrl = url;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    try {
      const q = queryFromBody(String(this.__ttUrl || ''), body);
      if (q) rememberSearch(q);
    } catch (_) { }
    return origSend.apply(this, arguments);
  };

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      try {
        const url = typeof input === 'string' ? input : input && input.url;
        const q = queryFromBody(url, init && init.body);
        if (q) rememberSearch(q);
      } catch (_) { }
      return origFetch.apply(this, arguments);
    };
  }
}

export function showRecentSearches() {
  const list = getRecentSearches();
  const items = list.map((q) =>
    buttonItem({ title: q }, { icon: 'SEARCH' }, [
      { signalAction: { signal: 'POPUP_BACK' } },
      { searchEndpoint: { query: q } }
    ])
  );

  if (items.length) {
    items.push(
      buttonItem({ title: t('recentSearches.clear') }, { icon: 'CLEAR_COOKIES' }, [
        { customAction: { action: 'CLEAR_RECENT_SEARCHES' } },
        { signalAction: { signal: 'POPUP_BACK' } }
      ])
    );
  } else {
    items.push(overlayMessageRenderer(t('recentSearches.empty')));
  }

  showModal(
    { title: t('recentSearches.title'), subtitle: t('recentSearches.subtitle') },
    overlayPanelItemListRenderer(items, 0),
    'tt-recent-searches'
  );
}

import { appendFileOnlyLog } from './log.js';

// Which page YouTube TV is showing, from the URL or from a response.

function browseIdToPage(id) {
  const b = String(id || '').toLowerCase();
  if (b.includes('fesubscription')) return 'subscriptions';
  if (b.startsWith('uc')) return 'channel';
  if (b === 'fehistory') return 'history';
  if (b === 'felibrary') return 'library';
  if (b === 'feplaylist_aggregation') return 'playlists';
  if (b === 'femy_youtube' || b === 'vlwl' || b === 'vlll' || b.startsWith('vlpl')) return 'playlist';
  return null;
}

export const detectPageFromBrowseId = browseIdToPage;

export function detectCurrentPage() {
  try {
    const hash = location.hash ? location.hash.substring(1) : '';
    const cParam = (
      hash.match(/(?:^|[?&])c=([^&]+)/i)?.[1] ||
      location.search.match(/(?:^|[?&])c=([^&]+)/i)?.[1] || ''
    ).toLowerCase();
    if (hash.startsWith('/watch')) return 'watch';
    if (hash.startsWith('/channel/') || hash.startsWith('/c/') || hash.startsWith('/@')) return 'channel';
    const fromC = browseIdToPage(cParam);
    if (fromC) return fromC;
    return hash === '/' ? 'home'
      : hash.startsWith('/search') ? 'search'
      : (hash.split('?')[1]?.split('&')[0]?.split('=')[1] || 'home').replace('FE', '').replace('topics_', '');
  } catch {
    return 'home';
  }
}

export function detectPageFromResponse(response) {
  try {
    if (response?.contents?.singleColumnWatchNextResults) return 'watch';
    for (const entry of response?.responseContext?.serviceTrackingParams || []) {
      for (const param of entry?.params || []) {
        if (param?.key === 'browse_id') {
          const page = browseIdToPage(param.value);
          if (page) return page;
        }
      }
    }
    const targetId = String(response?.contents?.tvBrowseRenderer?.targetId || '').toLowerCase();
    if (targetId.startsWith('browse-feed')) {
      const page = browseIdToPage(targetId.replace('browse-feed', ''));
      if (page) return page;
    }
    return browseIdToPage(response?.currentVideoEndpoint?.watchEndpoint?.browseEndpoint?.browseId);
  } catch {
    return null;
  }
}

export function detectAndStorePage(pageName, source = 'unknown') {
  if (pageName) {
    const prev = window.__ttLastDetectedPage;
    window.__ttLastDetectedPage = pageName;
    if (prev !== pageName) appendFileOnlyLog('page.store', { source, previous: prev, next: pageName });
  }
  return pageName;
}

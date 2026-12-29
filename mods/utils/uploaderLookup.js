// Who uploaded a video, through YouTube's oEmbed endpoint. Feed and search
// tiles carry no channel id, and may show an artist or "X und 2 weitere"
// instead of the channel.

/** The handle ("@name", lower case) in a channel link, or ''. */
export function handleFromUrl(url) {
  const match = /(?:^|youtube\.com)\/(@[^/?#]+)/.exec(String(url || ''));
  if (!match) return '';
  try { return decodeURIComponent(match[1]).toLowerCase(); } catch (_) { return match[1].toLowerCase(); }
}

/** Resolves to { name, handle }, or null when YouTube does not say. */
export function fetchUploader(videoId) {
  const url = 'https://www.youtube.com/oembed?format=json&url='
    + encodeURIComponent('https://www.youtube.com/watch?v=' + videoId);
  return fetch(url, { credentials: 'omit' })
    .then(res => (res.ok ? res.json() : null))
    .then((data) => {
      const name = String((data && data.author_name) || '').trim().slice(0, 100);
      return name ? { name, handle: handleFromUrl(data.author_url) } : null;
    })
    .catch(() => null);
}

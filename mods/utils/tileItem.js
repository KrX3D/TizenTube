import { lockupVideoId, lockupSubtitle } from './lockupViewModel.js';

// Id and title of a tile item, whatever renderer shape YouTube sent it in.

export function getItemVideoId(item) {
  // richItemRenderer is a wrapper, not a renderer — the real tile sits inside
  // it. Unwrapped first so every shape below is reached either way.
  const inner = item?.richItemRenderer?.content || item;
  return String(
    inner?.tileRenderer?.contentId ||
    inner?.tileRenderer?.onSelectCommand?.watchEndpoint?.videoId ||
    inner?.tileRenderer?.onSelectCommand?.watchEndpoint?.playlistId ||
    inner?.tileRenderer?.onSelectCommand?.reelWatchEndpoint?.videoId ||
    // lockupViewModel gained support across the codebase in the ca60382 port,
    // but this extractor was left tileRenderer-only. Anything lockup-shaped
    // therefore came back as '' — invisible to duplicate detection and to the
    // playlist unique-id floor, with no log line to say so.
    lockupVideoId(inner) ||
    inner?.videoRenderer?.videoId ||
    inner?.gridVideoRenderer?.videoId ||
    inner?.compactVideoRenderer?.videoId ||
    ''
  );
}

/** Human-readable title for an item, for diagnostics only. */
export function getItemTitle(item) {
  const inner = item?.richItemRenderer?.content || item;
  return inner?.tileRenderer?.metadata?.tileMetadataRenderer?.title?.simpleText
    || inner?.lockupViewModel?.metadata?.lockupMetadataViewModel?.title?.content
    || inner?.videoRenderer?.title?.runs?.[0]?.text
    || inner?.videoRenderer?.title?.simpleText
    || inner?.gridVideoRenderer?.title?.runs?.[0]?.text
    || inner?.compactVideoRenderer?.title?.runs?.[0]?.text
    || null;
}

/** The channel a tile belongs to, as shown on the tile itself. */
export function channelNameOf(item) {
  try {
    const line = item?.tileRenderer?.metadata?.tileMetadataRenderer?.lines?.[0]
      ?.lineRenderer?.items?.[0]?.lineItemRenderer?.text;
    if (line) {
      if (line.simpleText) return String(line.simpleText);
      if (Array.isArray(line.runs)) return line.runs.map(r => r?.text || '').join('');
    }
    const fromLockup = lockupSubtitle(item);
    if (fromLockup) return String(fromLockup);
  } catch (_) { }
  return '';
}

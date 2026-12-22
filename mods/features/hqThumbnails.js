import { configRead } from '../config.js';
import { isLockupVideo, lockupVideoId, lockupWatchEndpoint, lockupThumbnails } from '../utils/lockupViewModel.js';

export function hqify(items) {
  items.forEach((item, index) => {
    try {
      const isLockup = isLockupVideo(item);
      if (!item.tileRenderer && !isLockup) return;
      if (!isLockup && item.tileRenderer.style !== 'TILE_STYLE_YTLR_DEFAULT') return;
      if (!configRead('enableHqThumbnails')) return;
      const videoID = isLockup
        ? (lockupVideoId(item) || lockupWatchEndpoint(item)?.videoId)
        : item.tileRenderer.onSelectCommand?.watchEndpoint?.videoId;
      if (!videoID) return;
      // Both shapes keep their image list as a plain array, so the in-place
      // upgrade below (hqdefault now, sddefault once the HEAD probe confirms
      // it exists) works the same either way.
      const thumbs = isLockup
        ? lockupThumbnails(item)
        : item.tileRenderer.header?.tileHeaderRenderer?.thumbnail?.thumbnails;
      if (!thumbs || !thumbs[0]?.url) return;
      thumbs[0] = { url: `https://i.ytimg.com/vi/${videoID}/hqdefault.jpg`, width: 480, height: 360 };
      setTimeout(() => {
        fetch(`https://i.ytimg.com/vi/${videoID}/sddefault.jpg`, { method: 'HEAD' })
          .then(res => { if (res.ok) thumbs[0] = { url: `https://i.ytimg.com/vi/${videoID}/sddefault.jpg`, width: 640, height: 480 }; })
          .catch(() => {});
      }, index * 50);
    } catch (_) { }
  });
}

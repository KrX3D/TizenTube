import { configRead } from '../config.js';

export function addPreviews(items) {
  if (!configRead('enablePreviews')) return;
  for (const item of items) {
    try {
      if (item.tileRenderer) {
        const watchEndpoint = item.tileRenderer.onSelectCommand;
        if (item.tileRenderer?.onFocusCommand?.playbackEndpoint) continue;
        if (item.tileRenderer?.onFocusCommand?.commandExecutorCommand) continue;
        item.tileRenderer.onFocusCommand = { startInlinePlaybackCommand: { blockAdoption: true, caption: false, delayMs: 3000, durationMs: 40000, muted: false, restartPlaybackBeforeSeconds: 10, resumeVideo: true, playbackEndpoint: watchEndpoint } };
      }
    } catch (_) { }
  }
}

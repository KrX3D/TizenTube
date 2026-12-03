import { configRead } from '../config.js';
import { appendFileOnlyLog } from './hideWatched.js';
import { mainVideoId } from './playbackProgress.js';

/**
 * resumePosition.js — resume from the last watched position even when the
 * video is opened from a tile loaded before it was watched. Ported from
 * upstream reisxd/TizenTube#781 (enableResumeFix, default on).
 *
 * A tile's watchEndpoint.startTimeSeconds is what YouTube knew when the page
 * was fetched. Watch part of a video, go back to the same page without a
 * refresh, open the tile again: it starts from the old position, usually 0:00.
 * History works because it is fetched again.
 *
 * While a video plays its position is kept in localStorage (every 5 s and on
 * pause/end). resolveCommand.js calls applyRememberedPosition() for every
 * watchEndpoint, which raises startTimeSeconds to the remembered position.
 * The same field resumeOutOfVideo.js and pictureInPicture.js use.
 *
 * Unlike upstream, the position comes from the <video> element through
 * playbackProgress.js's mainVideoId(), so previews and ads (length does not
 * match the watched video) are never stored.
 */

const STORE_KEY = 'ytaf-resume-positions';
const MAX_ENTRIES = 200;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SAVE_EVERY_MS = 5000;
const MIN_POSITION_S = 10;   // too early to be worth resuming
const END_MARGIN_S = 20;     // this close to the end counts as finished
const END_RATIO = 0.95;

let _lastSaveAt = 0;

function load() {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === 'object' ? data : {};
  } catch (_) {
    return {};
  }
}

function save(data) {
  try {
    const now = Date.now();
    const ids = Object.keys(data).filter((id) => now - data[id].ts < MAX_AGE_MS);
    ids.sort((a, b) => data[b].ts - data[a].ts);
    const trimmed = {};
    for (const id of ids.slice(0, MAX_ENTRIES)) trimmed[id] = data[id];
    window.localStorage.setItem(STORE_KEY, JSON.stringify(trimmed));
  } catch (_) { /* storage full or unavailable: resuming is best effort */ }
}

/** Store a video's position, or drop it once the video is (almost) finished. */
export function rememberPosition(videoId, time, duration) {
  if (!videoId || !isFinite(time)) return;
  const finished = isFinite(duration) && duration > 0 &&
    (duration - time < END_MARGIN_S || time / duration > END_RATIO);
  // An early position is neither stored nor allowed to erase a stored one:
  // a closing player can briefly report 0 for the video it leaves.
  if (!finished && time < MIN_POSITION_S) return;
  const data = load();
  if (finished) {
    if (!data[videoId]) return;
    delete data[videoId];
  } else {
    data[videoId] = { t: Math.floor(time), ts: Date.now() };
  }
  save(data);
}

/**
 * Raise a watchEndpoint's startTimeSeconds to the remembered position before
 * it is played. An explicit 0 is left alone ("play from the beginning").
 * Returns true when the endpoint was changed.
 */
export function applyRememberedPosition(watchEndpoint) {
  try {
    if (!watchEndpoint?.videoId || !configRead('enableResumeFix')) return false;
    if (watchEndpoint.startTimeSeconds === 0) return false;
    const entry = load()[watchEndpoint.videoId];
    if (!entry || Date.now() - entry.ts > MAX_AGE_MS) return false;
    const current = Number(watchEndpoint.startTimeSeconds) || 0;
    if (entry.t <= current) return false;
    watchEndpoint.startTimeSeconds = entry.t;
    appendFileOnlyLog('resumePosition.applied', { videoId: watchEndpoint.videoId, from: current, to: entry.t });
    return true;
  } catch (_) {
    return false;
  }
}

function onMedia(evt) {
  try {
    if (!configRead('enableResumeFix')) return;
    const video = evt?.target;
    if (!video || String(video.tagName || '').toUpperCase() !== 'VIDEO') return;
    if (evt.type === 'timeupdate') {
      const now = Date.now();
      if (now - _lastSaveAt < SAVE_EVERY_MS) return;
      _lastSaveAt = now;
    }
    const videoId = mainVideoId(video);
    if (!videoId) return;
    const duration = Number(video.duration);
    const time = evt.type === 'ended' ? duration : Number(video.currentTime);
    rememberPosition(videoId, time, duration);
  } catch (_) { }
}

if (!window.__ttResumePositionInit) {
  window.__ttResumePositionInit = true;
  try {
    document.addEventListener('timeupdate', onMedia, true);
    document.addEventListener('pause', onMedia, true);
    document.addEventListener('ended', onMedia, true);
  } catch (_) { }
}

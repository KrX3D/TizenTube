// Standalone only: says why a video is stuck when the TV cannot look up names.
//
// On the 6.5 TV (2026-12-09) a video stopped mid-play and, reopened, showed
// only the loading animation: the TV's resolver had stopped answering, so the
// player could not reach its video hosts. Nothing on screen said so. The
// service watches DNS (standalone/service/index.js watchDns) and, when the
// TV's resolver fails, asks the DNS servers directly to tell a stuck TV from
// unreachable servers. This module reads that state (CDP path: the injector
// poll sets window.__ttDnsState; proxy path: GET /tizentube/dnsState) and
// shows a toast while a video makes no progress, plus one when DNS is back.

import { showToast } from '../ui/ytUI.js';
import { appendFileOnlyLog } from './hideWatched.js';
import { isStandalonePage } from './remoteAccess.js';
import { t } from 'i18next';

const CHECK_MS = 4000;
// No progress for this long, with the video not ready to play, counts as stuck.
const STUCK_MS = 8000;
// While still stuck, the toast comes back this often.
const REPEAT_MS = 60000;

let lastTime = -1;
let stillSince = 0;
let lastToastAt = 0;
let toldBad = false;
let fetching = false;

function onWatchPage() {
  return /^#\/watch/.test(window.location.hash || '');
}

function videoStuck(now) {
  const video = onWatchPage() ? document.querySelector('video') : null;
  // readyState 3+ means it can play: either playing or paused by the viewer.
  if (!video || video.readyState >= 3 || video.ended) {
    lastTime = -1;
    stillSince = now;
    return false;
  }
  if (video.currentTime !== lastTime) {
    lastTime = video.currentTime;
    stillSince = now;
    return false;
  }
  return now - stillSince >= STUCK_MS;
}

function readState() {
  if (window.location.hostname !== 'localhost') {
    return Promise.resolve(window.__ttDnsState || null);
  }
  if (fetching) return Promise.resolve(null);
  fetching = true;
  return fetch('/tizentube/dnsState')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((state) => { fetching = false; return state; });
}

function badMessage(state) {
  if (state.cause === 'tv') return t('toasts.dnsNotice.tv');
  if (state.cause === 'servers') return t('toasts.dnsNotice.servers', { servers: (state.servers || []).join(', ') });
  return t('toasts.dnsNotice.unknown');
}

function check() {
  const now = Date.now();
  const stuck = videoStuck(now);
  // The proxy path only asks the service when there is something to say.
  if (!stuck && !toldBad) return;

  readState().then((state) => {
    if (!state) return;
    if (state.ok) {
      if (toldBad) {
        toldBad = false;
        appendFileOnlyLog('dnsNotice.recovered', {});
        showToast('TizenTube', t('toasts.dnsNotice.recovered'));
      }
      return;
    }
    if (!stuck || now - lastToastAt < REPEAT_MS) return;
    lastToastAt = now;
    toldBad = true;
    appendFileOnlyLog('dnsNotice.shown', {
      cause: state.cause,
      hung: state.hung,
      failingForSec: state.since ? Math.round((now - state.since) / 1000) : null,
      stuckForSec: Math.round((now - stillSince) / 1000)
    });
    showToast(t('toasts.dnsNotice.title'), badMessage(state));
  });
}

if (isStandalonePage()) {
  setInterval(check, CHECK_MS);
}

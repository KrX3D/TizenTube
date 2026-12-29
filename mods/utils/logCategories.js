import { configRead } from '../config.js';

// Log category filtering and verbosity (see AGENTS.md "Hard-won lessons").
//
// Every structured log line in this codebase goes through
// utils/log.js's appendFileOnlyLog, and every label is already namespaced
// by feature ("playlist.batch_collect.fetching", "hideVideo.removed",
// "adblock.stripped", ...). That existing convention is what makes filtering
// possible without touching ~110 call sites: the text before the first dot
// identifies the feature, so one lookup here decides whether a line is kept.
//
// Why this matters beyond tidy output: window.__ttLogQueue is capped at 100
// entries and is JSON.stringify'd in-page, on YouTube's own render thread,
// once per second (see logServer.js). Turning off the categories you aren't
// working on removes that work at the source rather than filtering it on the
// receiving end, which is the difference between "noisy logs" and "the TV
// stutters while navigating".

// Label prefix -> category. Prefixes not listed here fall into 'other', which
// is enabled by default so a newly added label is never silently swallowed.
//
// That default is the right one and it has a cost worth knowing about: a
// prefix nobody mapped still logs, it just logs under a category nobody would
// think to switch off. An audit of one day's capture against this table found
// eleven prefixes in that state, including tiles (43 lines, the loudest thing
// outside 'player'), longPress, reload and badgedVideo, and two of them —
// tiles against tile, longPress against addLongPress — were near misses of a
// prefix that IS here.
//
// So when adding a label, add its prefix here too. The check is cheap: grep
// the codebase for appendFileOnlyLog(' and compare the prefixes against the
// keys below.
const PREFIX_CATEGORY = {
  // Navigation and page detection — the "what am I looking at" tier.
  page: 'nav', parse: 'nav', nav: 'nav', home: 'nav',
  watchNext: 'nav', pivot: 'nav', tab: 'nav', tabs: 'nav',

  ads: 'ads', adblock: 'ads',

  shorts: 'shorts',

  hideVideo: 'watched', deep: 'watched', hideWatched: 'watched',
  watchHistory: 'watched',
  // Found by the check below rather than by reading: marking a video watched
  // belongs with the rest of the watched handling, and it was mine, added
  // without a mapping while writing the very audit that caught it.
  markWatched: 'watched',

  playlist: 'playlist', consolidate: 'playlist',

  membersOnly: 'filters', survey: 'filters', channelShelf: 'filters',
  specialPlaylist: 'filters', libraryTab: 'filters', duplicate: 'filters',
  channelHider: 'filters', musicShelf: 'filters', aggregateShelf: 'filters',
  homeRow: 'filters', aiChannel: 'filters',
  // Not interested and Don't recommend channel, which is what the filters
  // category covers on the response side too.
  feedback: 'filters',
  badge: 'filters', badgedVideo: 'filters', filters: 'filters',

  shelf: 'shelves', shelfItem: 'shelves', processShelves: 'shelves',
  tile: 'shelves', addLongPress: 'shelves', sidebar: 'shelves',
  // tiles as well as tile, and longPress as well as addLongPress. Both pairs
  // were a near miss: the singular was mapped, the plural was not, so turning
  // 'shelves' off left the loudest of them running. tiles.countsStripped was
  // 43 lines in one day's capture, more than any other non-player prefix.
  tiles: 'shelves', longPress: 'shelves', browseTileMenu: 'shelves',

  dearrow: 'thumbs', thumbs: 'thumbs',

  resume: 'player', screenOff: 'player', stopTimer: 'player', playerRequest: 'player',
  // The startup account selector, which is navigation rather than playback.
  whosWatching: 'nav',
  captionStyle: 'player', player: 'player',
  unwedge: 'player', reload: 'player',

  // Its own category rather than folded into 'player', because the volumes
  // are nothing alike. One capture held 7302 SponsorBlock lines against 29942
  // in the whole file, while the player diagnostics the same person was
  // reading came to a few dozen — so switching the noise off used to mean
  // switching off the thing being looked at.
  sponsorblock: 'sponsorblock',

  // Startup check for renamed icons/internals; on whenever 'other' is.
  internals: 'other',
  // Rare (YouTube's alert boxes between rows) and its content is the point.
  pageAlert: 'other',
  // One line per distinct Home row and session, kept for the same reason.
  homeShelf: 'other',
  // The Subscriptions channel picker and its unfiltered fetch: one line per
  // opening, so on with 'other' rather than lost with 'filters'.
  subscriptionChannels: 'other', browseRaw: 'other',

  // Not a label prefix any real line uses: this is the name the former
  // setting is read under, via isCategoryEnabled('playbackDiag.'). Without it
  // the lookup falls through to 'other', which is on by default, so the
  // costly playback timing would have come back on for everyone.
  playbackDiag: 'playbackDiag',
};

// playbackDiag was its own on/off setting a level up in the menu until it was
// asked to live here with the rest. It differs from the others in one way
// worth knowing: the categories above FILTER lines that are produced anyway,
// while this one stops the work being done at all — it gates the parse timing
// and the heartbeat, not just their output. That makes it stronger than a
// category, not weaker, so putting it in the same list costs nothing and reads
// better than a separate switch.
export const LOG_CATEGORIES = [
  'nav', 'ads', 'shorts', 'watched', 'playlist',
  'filters', 'shelves', 'thumbs', 'player', 'sponsorblock',
  'playbackDiag', 'other',
];

export function categoryForLabel(label) {
  const prefix = String(label || '').split('.')[0];
  return PREFIX_CATEGORY[prefix] || 'other';
}

// Labels never filtered by category.
//
// Only the startup report, and it has to be here: a line whose job is to say
// which categories are off cannot be silenced by a category being off. Entries
// ending in a dot match by prefix, as in VERBATIM_LABELS.
const ALWAYS_LABELS = ['logCategories.'];

function isAlwaysLabel(label) {
  try {
    const name = String(label);
    for (let i = 0; i < ALWAYS_LABELS.length; i++) {
      const entry = ALWAYS_LABELS[i];
      if (entry.charAt(entry.length - 1) === '.') {
        if (name.lastIndexOf(entry, 0) === 0) return true;
      } else if (name === entry) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Which categories are on, which are off, and whether filtering applies.
 *
 * `filtering: false` means the stored list was missing or unreadable, so
 * isCategoryEnabled is letting everything through — a different situation from
 * every category happening to be enabled, and worth telling apart in a capture.
 */
export function categoryState() {
  try {
    const enabled = configRead('logCategories');
    if (!Array.isArray(enabled)) {
      return { on: LOG_CATEGORIES.slice(), off: [], filtering: false };
    }
    const on = [];
    const off = [];
    for (let i = 0; i < LOG_CATEGORIES.length; i++) {
      (enabled.indexOf(LOG_CATEGORIES[i]) !== -1 ? on : off).push(LOG_CATEGORIES[i]);
    }
    return { on, off, filtering: true };
  } catch {
    return { on: LOG_CATEGORIES.slice(), off: [], filtering: false };
  }
}

export function isCategoryEnabled(label) {
  try {
    if (isAlwaysLabel(label)) return true;
    const enabled = configRead('logCategories');
    // Not an array (corrupted config, or a build predating this key) — let
    // everything through rather than silently going dark.
    if (!Array.isArray(enabled)) return true;
    return enabled.includes(categoryForLabel(label));
  } catch {
    return true;
  }
}

// Fields kept in basic mode. Enough to answer "which page, which video, how
// many items, why" without carrying whole renderer payloads.
const BASIC_KEYS = [
  'page', 'pageName', 'pageHint', 'detectedPage', 'previous', 'next',
  'videoId', 'title', 'reason', 'count', 'items', 'before', 'after',
  'removed', 'batch', 'batches', 'enabled', 'source', 'style', 'msg', 'message',
];

// Labels whose payload is the whole point, exempt from basic mode's reduction.
//
// Basic turns an array into "[3]" and an object into "{…}", which is right for
// a narrative line and useless for a line that exists to be read as evidence:
// longPress.menuOpened reduced to a count says nothing about which entries
// reached the dialog, and hideVideo.summary without its reasons object
// is just a number that was already obvious from the screen. These stay whole
// in both modes.
//
// Keep this list short. A label belongs here only while someone is reading it
// to answer a question, and the honest moment to take one out is when that
// question is answered.
const VERBATIM_LABELS = [
  'longPress.menuOpened',
  'longPress.menuHandled',
  'longPress.menuThrew',
  'longPress.browseMenuSkipped',
  'longPress.browseMenuThin',
  'addLongPress.browseTile',
  'addLongPress.browseTileRejected',
  // The guide's section and renderer names are the whole content of this one.
  'sidebar.guideShape',
  // The whole of markWatched: every line it writes is a record of why a
  // request was or was not accepted, and basic mode was reducing the shape
  // fields that say where to look next.
  'markWatched.',
  // The list of disabled categories is the entire payload; basic mode would
  // reduce it to "[4]", which answers nothing.
  'logCategories.',
  // The two shapes being compared are the whole content of these lines.
  'playerRequest.',
  // The list of startup screens is the entire content of this line.
  'whosWatching.actions',
  'whosWatching.fired',
  'hideVideo.summary',
  'hideVideo.noProgressShape',
  // fromHistory is the whole point of this line: hidden because the account
  // watched it, or hidden because a percentage said so, are different claims.
  'hideVideo.removed',
  // The whole of watchHistory: how many ids, over how many pages, and what
  // each page gave. A count on its own cannot say whether a thin result is a
  // thin history or a walk that stopped early.
  'watchHistory.',
  'hideVideo.pageNotEnabled',
  // The three lines anyone reads when playback misbehaves. Basic mode was
  // dropping movedSec, ratio and stuck from the heartbeat and lastedMs from a
  // stall, which is everything they are for.
  'player.heartbeat',
  'player.stall',
  'player.stallOpen',
  'player.stallSummary',
  // The whole of playbackUnwedge, as a prefix. Every line it writes is a
  // record of a decision it made about the player, and basic mode was
  // stripping the numbers those decisions were made on — including the element
  // count that turned out to be the thing worth knowing.
  'unwedge.',
  // The whole alert box YouTube sent (pageAlertLog.js): its text and buttons
  // are what the line exists for.
  'pageAlert.',
  // What a Home row is made of (homeShelfLog.js), read to pick hide options.
  'homeShelf.',
];

/**
 * Whether a label keeps its payload whole.
 *
 * An entry ending in a dot covers everything beneath it, so a file whose every
 * line is evidence can say so once instead of listing seven labels and
 * forgetting the eighth.
 */
export function isVerbatimLabel(label) {
  try {
    const name = String(label);
    for (let i = 0; i < VERBATIM_LABELS.length; i++) {
      const entry = VERBATIM_LABELS[i];
      if (entry.charAt(entry.length - 1) === '.') {
        if (name.lastIndexOf(entry, 0) === 0) return true;
      } else if (name === entry) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Reduce a payload for basic verbosity.
 *
 * Basic is meant to read as a narrative — which page opened, which video
 * started, how many items a filter removed — not as a data dump. Detailed
 * keeps the payload untouched, which is the behaviour this codebase had
 * before categories existed.
 */
export function applyVerbosity(payload, label) {
  try {
    if (isVerbatimLabel(label)) return payload;
    if (configRead('logVerbosity') !== 'basic') return payload;
    if (!payload || typeof payload !== 'object') return payload;
    if (Array.isArray(payload)) return { count: payload.length };
    const out = {};
    for (const key of BASIC_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(payload, key)) continue;
      const value = payload[key];
      if (value === null || value === undefined) continue;
      // Nested objects are what make detailed mode expensive; in basic mode
      // record only that something was there.
      if (typeof value === 'object') {
        out[key] = Array.isArray(value) ? `[${value.length}]` : '{…}';
      } else {
        out[key] = value;
      }
    }
    return out;
  } catch {
    return payload;
  }
}

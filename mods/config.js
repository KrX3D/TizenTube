const CONFIG_KEY = 'ytaf-configuration';
const defaultConfig = {
  enableAdBlock: true,
  enableSponsorBlock: true,
  enableSponsorBlockToasts: true,
  sponsorBlockManualSkips: ['intro', 'outro', 'filler'],
  enableSponsorBlockSponsor: true,
  enableSponsorBlockIntro: true,
  enableSponsorBlockOutro: true,
  enableSponsorBlockInteraction: true,
  enableSponsorBlockSelfPromo: true,
  enableSponsorBlockPreview: true,
  enableSponsorBlockMusicOfftopic: true,
  enableSponsorBlockFiller: false,
  enableSponsorBlockHighlight: true,
  videoSpeed: 1,
  preferredVideoQuality: 'auto',
  enableDeArrow: true,
  enableDeArrowThumbnails: false,
  enableReturnYoutubeDislike: false,
  focusContainerColor: '#0f0f0f',
  routeColor: '#0f0f0f',
  enableFixedUI: (window.h5vcc && window.h5vcc.tizentube) ? false : true,
  enableHqThumbnails: true,
  enableChapters: true,
  enableLongPress: true,
  longPressMenuOrder: [],
  longPressMenuHidden: [],
  longPressShowPlaylists: false,
  hiddenChannels: [],
  // Hidden on the Subscriptions page only; see subscriptionChannelFilter.js.
  subscriptionHiddenChannels: [],
  longPressPlaylistIds: [],
  longPressPlaylistOrder: [],
  enableShorts: false,
  dontCheckUpdateUntil: 0,
  enableWhoIsWatchingMenu: false,
  permanentlyEnableWhoIsWatchingMenu: false,
  enableWhosWatchingMenuOnAppExit: false,
  enableShowUserLanguage: true,
  enableShowOtherLanguages: false,
  enableCaptionStylePersistence: true,
  enableStopForcedSubtitles: false,
  captionStyleSettings: null,
  captionsEnabled: null,
  captionsOnCommand: null,
  captionRawKeyBackups: {},
  showWelcomeToast: false,
  enablePreviousNextButtons: false,
  enableSuperThanksButton: false,
  enableAIAskButton: false,
  enableSpeedControlsButton: true,
  enablePatchingVideoPlayer: true,
  enableMPButton: true,
  enableSwapMPWithPIP: false,
  // Buttons removed from the action row under the player.
  hidePlayerJoinButton: false,
  hidePlayerSubscribeButton: false,
  hidePlayerThumbsButtons: false,
  // Retired, both of them. One button draws both thumbs and the TVs ignore
  // the renderer's hideDislikeButton flag, so neither half could be hidden
  // on its own. Read only so a setting stored by an older build still hides
  // the thumbs; hidePlayerThumbsButtons is the one that is offered.
  hidePlayerLikeButton: false,
  hidePlayerDislikeButton: false,
  hidePlayerSaveButton: false,
  hidePlayerCommentsButton: false,
  hidePlayerAboutButton: false,
  hidePlayerPreviousButton: false,
  hidePlayerNextButton: false,
  enablePreviews: false,
  // Nudge a player that has stopped with data already buffered — see
  // playbackUnwedge.js. On by default because the alternative, measured on
  // device, is a freeze that only a manual app restart clears.
  enablePlaybackUnwedge: true,
  enableHideWatchedVideos: true,
  hideWatchedVideosThreshold: 5,
  // Exceptions to hiding watched videos — see hideWatchedExemptions.js. Each
  // holds {id, title} entries; the title is only ever for the settings screen
  // to have something readable to show.
  hideWatchedExemptPlaylists: [],
  hideWatchedExemptChannelPages: [],
  hideWatchedExemptChannelNames: [],
  // On at least one supported TV the response carries no watch state at all,
  // so without this the filter can only hide what was watched on that TV.
  hideWatchedVideosFromHistory: true,
  hideWatchedVideosPages: [
      'home',
      'search',
      'music',
      'gaming',
      'subscriptions',
      'channel',
      'playlist',
      'more',
      'watch'
  ],
  hiddenLibraryTabIds: ['festorefront', 'fecollection_podcasts', 'femy_videos', 'fehistory', 'femy_youtube', 'feplaylist_aggregation', 'femusic_last_played'],
  hiddenSpecialPlaylistShelves: ['WL', 'LL'],
  hiddenSpecialPlaylistTiles: ['WL', 'LL'],
  enableHideEndScreenCards: false,
  enableYouThereRenderer: false,
  lastAnnouncementCheck: 0,
  enableScreenDimming: false,
  dimmingTimeout: 60,
  dimmingOpacity: 0.5,
  enablePaidPromotionOverlay: false,
  speedSettingsIncrement: 0.25,
  preferredVideoCodec: 'any',
  // Allow HDR streams; off plays the SDR version of HDR videos (hdr.js)
  enableHdr: true,
  // Resume from the last watched position on tiles loaded before watching (resumePosition.js)
  enableResumeFix: true,
  launchToOnStartup: null,
  reloadHomeOnStartup: true,
  // Startup check that toasts icon/internal names YouTube renamed or removed
  // (mods/features/internalsCheck.js). Silent when everything is found.
  enableInternalsCheck: true,
  // Remember search queries for Settings > Navigation > Recent Searches (recentSearches.js)
  enableRecentSearches: true,
  // Last duration picked in Settings > Playback > Stop timer (stopTimer.js)
  stopTimerMinutes: 30,
  // Standalone app only: TizenTube's row on the TV home bar (Smart Hub
  // Preview, TVs up to 2021). Counts per section; 0 leaves a section out.
  homeBarPreviewEnabled: true,
  homeBarPreviewHistoryCount: 1,
  homeBarPreviewPlaylistCount: 3,
  homeBarPreviewSubscriptionCount: 6,
  disabledSidebarContents: ['TROPHY', 'NEWS', 'YOUTUBE_MUSIC', 'BROADCAST', 'CLAPPERBOARD', 'LIVE', 'GAMING', 'TAB_MORE', 'SEARCH'],
  sidebarContentsOrder: [],
  disableChannelsOnSidebar: false,
  // The account row above Home. Off by default: it is the only way to switch
  // account from the sidebar, so nobody should lose it without asking.
  hideAccountOnSidebar: false,
  enableUpdater: true,
  autoFrameRate: false,
  autoFrameRatePauseVideoFor: 0,
  enableSigninReminder: false,
  sortSubscriptionsByAlphabet: false,
  enableDebugConsole: false,
  enableDebugLogging: false,
  debugConsolePosition: 'top-left',
  debugConsoleHeight: 1054,
  // Remote access page on the LAN (standalone only, port 8098, PIN). Kept
  // across restarts: it costs the page nothing, and the service keeps its
  // own copy so the port is there before the page loads.
  enableRemoteAccess: false,
  // Lets that page run JavaScript in this page. Off unless asked for.
  enableRemoteEval: false,
  // Every category on by default, so upgrading changes nothing until the
  // user narrows it down. 'basic' vs 'detailed' controls payload depth.
  // sponsorblock is listed but deliberately NOT on by default: it was the
  // loudest thing in the log by a wide margin, and nobody turned it on.
  // sponsorblock and playbackDiag are listed as categories but deliberately
  // absent here: both were off by default before, and both are loud or costly
  // enough that nobody should get them without asking.
  logCategories: ['nav', 'ads', 'shorts', 'watched', 'playlist', 'filters', 'shelves', 'thumbs', 'player', 'other'],
  logVerbosity: 'detailed',
  // syslog output, independent of the log server above.
  syslogEnabled: false,
  syslogHost: '',
  syslogPort: 514,
  syslogFacility: 16,
  syslogAppName: 'TizenTube',
  syslogHostname: '',
  enableClock: false,
  isClock12HourFormat: false,
  clockShowSeconds: false,
  clockHideWhenVideoPlaying: false,
  disableEnlargingThumbnails: false,
  enableShrinkingThumbnails: false,
  enableKeywordHider: false,
  // Empty means the built-in list in features/keywordHider.js, which is
  // where it lives so that an upgrade reaches a config that already has an
  // empty list written into it. Anything set here is taken as deliberate.
  hiddenTitleKeywords: [],
  hideMembersOnlyVideos: false,
  hideViewCounts: false,
  hideQualityBadges: false,
  hidePaidVideos: false,
  hideFreeWithAdsVideos: false,
  hideDuplicateVideos: false,
  hideAggregateShelf: false,
  hideChannelShelves: false,
  hideMusicShelf: false,
  hideSurveys: false,
  hidePremiumShelves: false,
  hidePageAlerts: true,
  enableJumpToPercentage: false,
  hideRelatedVideosPlayer: false,
  spoofViewport: 'disabled',
  enableReloadOnResume: false,
  enableBixbyMicFix: false,
  enableInstantSeek: false,
  instantSeekDelayMs: 500,
  enableStopAtPlaylistEnd: false,
  enableRemainingTime: false,
  enableFinishTime: false,
};

/**
 * Keys that must not travel to another TV.
 *
 * Settings transfer copies the config from one TV to another, which only
 * makes sense for what you chose. These are either tied to the machine, to
 * the moment, or are state rather than a setting, and copying them would be
 * at best pointless and at worst wrong — spoofViewport is the clearest case,
 * since two TVs with different panels want different answers.
 *
 * Declared beside the defaults on purpose: a new key should be classified
 * where it is born, not somewhere a later reader has to go looking for.
 */
export const NON_TRANSFERABLE_KEYS = [
    // Tied to this screen.
    'spoofViewport',
    // Tied to this network, or to a receiver only this TV can reach.
    'syslogHost', 'syslogPort', 'syslogHostname', 'syslogAppName', 'syslogFacility',
    // State, not settings: carried across restarts for this TV alone.
    'dontCheckUpdateUntil', 'lastAnnouncementCheck',
    'captionStyleSettings', 'captionsEnabled', 'captionsOnCommand', 'captionRawKeyBackups',
    // Diagnostics that are deliberately off at every start anyway.
    'enableDebugConsole', 'enableDebugLogging', 'syslogEnabled',
    // Opens a LAN page on this TV: switched on per TV, never by another one.
    'enableRemoteAccess', 'enableRemoteEval',
];

/** The config, as stored. Used by settings transfer; nothing else should write it. */
export function configAll() {
    return { ...localConfig };
}

export function configDefault(key) {
    return Object.prototype.hasOwnProperty.call(defaultConfig, key) ? defaultConfig[key] : undefined;
}

/** Every key this build knows, so a payload cannot introduce unknown ones. */
export function configKnownKeys() {
    return Object.keys(defaultConfig);
}

let localConfig;
const populatedConfigWarnings = new Set();

try {
  const raw = window.localStorage[CONFIG_KEY];
  if (raw === undefined || raw === null || raw === '' || raw === 'undefined') {
    localConfig = { ...defaultConfig };
  } else {
    localConfig = JSON.parse(raw);
  }
  // A setting became a log category (playbackDiag). Anyone who had it on
  // keeps it on, and the old key is dropped so the config does
  // not carry a setting nothing reads. Only the STORED object is consulted:
  // configRead would hand back the default and migrate a choice nobody made.
  try {
    const MOVED = { enablePlaybackDiagnostics: 'playbackDiag' };
    let moved = false;
    for (const oldKey of Object.keys(MOVED)) {
      if (!Object.prototype.hasOwnProperty.call(localConfig, oldKey)) continue;
      const wasOn = localConfig[oldKey] === true;
      delete localConfig[oldKey];
      moved = true;
      if (!wasOn) continue;
      const cats = Array.isArray(localConfig.logCategories)
        ? localConfig.logCategories.slice()
        : defaultConfig.logCategories.slice();
      if (cats.indexOf(MOVED[oldKey]) === -1) cats.push(MOVED[oldKey]);
      localConfig.logCategories = cats;
    }
    if (moved) window.localStorage[CONFIG_KEY] = JSON.stringify(localConfig);
  } catch (err) {
    // A failed migration leaves the category off, which is the default.
  }
  // Settings retired because the thing they gated stopped being optional.
  // Playlist batch collection was switched on by hand while it was being
  // proven; it now follows the hide-watched options instead of carrying its
  // own, so the stored keys are dropped rather than sitting in the config as
  // settings nothing reads. diagSubscriptionsShelf gated a one-off diagnostic
  // that has since been removed.
  try {
    const RETIRED = ['enablePlaylistBatchCollect', 'playlistBatchCollectMaxBatches', 'diagSubscriptionsShelf'];
    let dropped = false;
    for (let i = 0; i < RETIRED.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(localConfig, RETIRED[i])) continue;
      delete localConfig[RETIRED[i]];
      dropped = true;
    }
    if (dropped) window.localStorage[CONFIG_KEY] = JSON.stringify(localConfig);
  } catch (err) {
    // A stored key nothing reads is harmless, so leaving it is a safe failure.
  }
} catch (err) {
  console.warn('Config read failed:', err);
  localConfig = { ...defaultConfig };
}

if (!localConfig || typeof localConfig !== 'object') {
  localConfig = { ...defaultConfig };
}

// The visual debug console (and the logging that feeds it) must always
// start off/hidden, regardless of what was last saved — confirmed
// on-device: leaving it enabled across a restart (e.g. after being turned
// on once to diagnose something) is suspected of contributing to the app
// hanging on startup. Overridden in memory only (not written back to
// storage), so re-enabling it from Settings during a session still works
// exactly as before — it just won't carry over to the next app start.
localConfig.enableDebugConsole = false;
localConfig.enableDebugLogging = false;

export function configRead(key) {
  if (localConfig[key] === undefined) {
    const hasDefault = Object.prototype.hasOwnProperty.call(defaultConfig, key);
    localConfig[key] = hasDefault ? defaultConfig[key] : undefined;
    if (hasDefault && !populatedConfigWarnings.has(key)) {
      populatedConfigWarnings.add(key);
      console.warn('Populating key', key, 'with default value', defaultConfig[key]);
    }
  }
  return localConfig[key];
}

export function configWrite(key, value) {
  console.info('Setting key', key, 'to', value);
  if (value === undefined) {
    delete localConfig[key];
  } else {
    localConfig[key] = value;
  }
  window.localStorage[CONFIG_KEY] = JSON.stringify(localConfig);
  configChangeEmitter.dispatchEvent(new CustomEvent('configChange', { detail: { key, value } }));
}

export const configChangeEmitter = {
  listeners: {},
  addEventListener(type, callback) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(callback);
  },
  removeEventListener(type, callback) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(cb => cb !== callback);
  },
  dispatchEvent(event) {
    const type = event.type;
    if (!this.listeners[type]) return;
    this.listeners[type].forEach(cb => {
      try {
        cb.call(this, event)
      } catch (_) {};
    });
  }
};

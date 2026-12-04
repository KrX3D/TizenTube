import { configRead } from '../config.js';
import { showModal, buttonItem, overlayPanelItemListRenderer, scrollPaneRenderer, overlayMessageRenderer, QrCodeRenderer } from './ytUI.js';
import qrcode from 'qrcode-npm';
import { t } from 'i18next';
import resolveCommand from '../resolveCommand.js';
import { getStandaloneVersion, moduleVersion } from '../version.js';
import { remoteAccessSubtitle } from '../features/remoteAccess.js';

const qrcodes = {};

const LIBRARY_TABS_DATA = [
    { value: 'femusic_last_played',    icon: 'YOUTUBE_MUSIC',  nameKey: 'settings.options.uiSettings.options.libraryTabs.options.music' },
    { value: 'festorefront',           icon: 'CLAPPERBOARD',   nameKey: 'settings.options.uiSettings.options.libraryTabs.options.moviesShows' },
    { value: 'fecollection_podcasts',  icon: 'BROADCAST',      nameKey: 'settings.options.uiSettings.options.libraryTabs.options.podcasts' },
    { value: 'femy_videos',            icon: 'VIDEO_YOUTUBE',  nameKey: 'settings.options.uiSettings.options.libraryTabs.options.myVideos' },
    { value: 'fehistory',              icon: 'TIMER',          nameKey: 'settings.options.uiSettings.options.libraryTabs.options.history' },
    { value: 'femy_youtube',           icon: 'PLAY_CIRCLE',    nameKey: 'settings.options.uiSettings.options.libraryTabs.options.watchLater' },
    { value: 'feplaylist_aggregation', icon: 'PLAY_ARROW',     nameKey: 'settings.options.uiSettings.options.libraryTabs.options.playlists' },
];
export const LIBRARY_TAB_IDS = LIBRARY_TABS_DATA.map(d => d.value);

// A row's subtitle is normally a plain string, baked in when the settings tree
// is built. That is wrong for anything the user can change from inside the
// menu: the numeric editor writes a new IP, but the row that displays it keeps
// showing the value captured when the tree was built, and re-entering the
// sub-menu re-renders the same frozen array rather than re-reading config. So a
// row may instead carry a function, resolved here at render time.
function resolveSubtitle(value) {
    if (typeof value !== 'function') return value;
    try {
        return value();
    } catch (err) {
        console.warn('[settings] subtitle getter failed:', err);
        return undefined;
    }
}

export default function modernUI(update, parameters) {
    const standaloneVersion = getStandaloneVersion();
    const versionText = standaloneVersion
        ? t('settings.ttSettings.versionInfo.standalone', { standaloneVersion, moduleVersion })
        : t('settings.ttSettings.versionInfo.module', { moduleVersion });

    const settings = [
        {
            name: t('settings.options.groups.ads'),
            icon: 'MONEY_HAND',
            value: null,
            menuId: 'tt-group-ads',
            menuHeader: t('settings.options.groups.ads'),
            options: [
                {
                    name: t('settings.options.adBlock'),
                    icon: 'DOLLAR_SIGN',
                    value: 'enableAdBlock'
                },
                {
                    name: t('settings.options.misc.options.paidPromoOverlay'),
                    icon: 'MONEY_HAND',
                    value: 'enablePaidPromotionOverlay'
                },
                {
                    name: t('settings.options.sponsorblock.title'),
                    icon: 'MONEY_HAND',
                    value: null,
                    menuId: 'tt-sponsorblock-settings',
                    menuHeader: {
                        title: t('settings.options.sponsorblock.title'),
                        subtitle: 'https://sponsor.ajay.app/'
                    },
                    options: [
                        {
                            name: t('settings.options.sponsorblock.options.enableSB'),
                            icon: 'MONEY_HAND',
                            value: 'enableSponsorBlock'
                        },
                        {
                            name: t('settings.options.sponsorblock.options.manualSkip'),
                            icon: 'DOLLAR_SIGN',
                            value: null,
                            arrayToEdit: 'sponsorBlockManualSkips',
                            menuId: 'tt-sponsorblock-manual-segment-skip',
                            options: [
                                {
                                    name: t('settings.options.sponsorblock.options.categories.sponsor'),
                                    icon: 'MONEY_HEART',
                                    value: 'sponsor'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.intro'),
                                    icon: 'PLAY_CIRCLE',
                                    value: 'intro'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.outro'),
                                    value: 'outro'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.interaction'),
                                    value: 'interaction'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.selfpromo'),
                                    value: 'selfpromo'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.preview'),
                                    value: 'preview'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.filler'),
                                    value: 'filler'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.music_offtopic'),
                                    value: 'music_offtopic'
                                }
                            ]
                        },
                        {
                            name: t('settings.options.sponsorblock.options.segments'),
                            icon: 'SETTINGS',
                            value: null,
                            menuId: 'tt-sponsorblock-segments',
                            options: [
                                {
                                    name: t('settings.options.sponsorblock.options.categories.sponsor'),
                                    icon: 'MONEY_HEART',
                                    value: 'enableSponsorBlockSponsor'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.intro'),
                                    icon: 'PLAY_CIRCLE',
                                    value: 'enableSponsorBlockIntro'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.outro'),
                                    value: 'enableSponsorBlockOutro'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.interaction'),
                                    value: 'enableSponsorBlockInteraction'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.selfpromo'),
                                    value: 'enableSponsorBlockSelfPromo'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.preview'),
                                    value: 'enableSponsorBlockPreview'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.filler'),
                                    value: 'enableSponsorBlockFiller'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.music_offtopic'),
                                    value: 'enableSponsorBlockMusicOfftopic'
                                },
                                {
                                    name: t('settings.options.sponsorblock.options.categories.highlights'),
                                    icon: 'LOCATION_POINT',
                                    value: 'enableSponsorBlockHighlight'
                                }
                            ]
                        },
                        {
                            name: t('settings.options.sponsorblock.options.showSBToasts'),
                            value: 'enableSponsorBlockToasts'
                        }
                    ]
                }
            ]
        },
        {
            name: t('settings.options.groups.playback'),
            icon: 'VIDEO_YOUTUBE',
            value: null,
            menuId: 'tt-group-playback',
            menuHeader: t('settings.options.groups.playback'),
            options: [
                {
                    name: t('settings.options.groups.playbackQuality'),
                    icon: 'VIDEO_QUALITY',
                    value: null,
                    menuId: 'tt-group-playback-quality',
                    menuHeader: t('settings.options.groups.playbackQuality'),
                    options: [
                        {
                            name: t('settings.options.videoPlayer.options.preferredVideoQuality.title'),
                            icon: 'VIDEO_QUALITY',
                            value: null,
                            menuId: 'tt-preferred-video-quality',
                            menuHeader: {
                                title: t('settings.options.videoPlayer.options.preferredVideoQuality.title'),
                                subtitle: t('settings.options.videoPlayer.options.preferredVideoQuality.subtitle')
                            },
                            options:
                                ['Auto', '2160p', '1440p', '1080p', '720p', '480p', '360p', '240p', '144p'].map((quality) => {
                                    return {
                                        name: quality === 'Auto' ? t('settings.options.videoPlayer.options.qualityAuto') : quality,
                                        key: 'preferredVideoQuality',
                                        value: quality.toLowerCase()
                                    }
                                })

                        },
                        {
                            name: t('settings.options.videoPlayer.options.preferredVideoCodec.title'),
                            icon: 'VIDEO_QUALITY',
                            value: null,
                            menuId: 'tt-preferred-video-codec',
                            menuHeader: {
                                title: t('settings.options.videoPlayer.options.preferredVideoCodec.title'),
                                subtitle: t('settings.options.videoPlayer.options.preferredVideoCodec.subtitle'),
                            },
                            options: ['any', 'vp9', 'av01', 'avc1'].map((codec) => {
                                return {
                                    name: codec === 'any' ? t('settings.options.videoPlayer.options.codecAny') : codec.toUpperCase(),
                                    key: 'preferredVideoCodec',
                                    value: codec
                                }
                            })
                        },
                        {
                            name: t('settings.options.videoPlayer.options.enableHdr'),
                            subtitle: t('settings.options.videoPlayer.options.enableHdrSubtitle'),
                            icon: 'VIDEO_QUALITY',
                            value: 'enableHdr'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.spoofViewport.title'),
                            icon: 'VIDEO_QUALITY',
                            value: null,
                            menuId: 'tt-spoof-viewport',
                            menuHeader: {
                                title: t('settings.options.videoPlayer.options.spoofViewport.title'),
                                subtitle: t('settings.options.videoPlayer.options.spoofViewport.subtitle')
                            },
                            options: [
                                { name: t('settings.options.videoPlayer.options.spoofViewport.disabled'), key: 'spoofViewport', value: 'disabled' },
                                { name: '2160p (4K)', key: 'spoofViewport', value: '2160p' },
                                { name: '1440p (2K)', key: 'spoofViewport', value: '1440p' },
                                { name: '1080p', key: 'spoofViewport', value: '1080p' }
                            ]
                        },
                        window.h5vcc && window.h5vcc.tizentube && window.h5vcc.tizentube.SetFrameRate ? {
                            name: t('settings.options.videoPlayer.options.afr'),
                            icon: 'SLOW_MOTION_VIDEO',
                            value: 'autoFrameRate'
                        } : null,
                        window.h5vcc && window.h5vcc.tizentube && window.h5vcc.tizentube.SetFrameRate ? {
                            name: t('settings.options.videoPlayer.options.afrPauseDuration.title'),
                            icon: 'TIMER',
                            value: null,
                            menuId: 'tt-auto-frame-rate-pause-duration',
                            menuHeader: {
                                title: t('settings.options.videoPlayer.options.afrPauseDuration.title'),
                                subtitle: t('settings.options.videoPlayer.options.afrPauseDuration.subtitle')
                            },
                            options: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map((seconds) => {
                                return {
                                    name: t(seconds === 1 ? 'settings.options.time.second' : 'settings.options.time.seconds', { count: seconds }),
                                    key: 'autoFrameRatePauseVideoFor',
                                    value: seconds * 1000
                                }
                            })
                        } : null
                    ]
                },
                {
                    name: t('settings.options.groups.playbackControls'),
                    icon: 'SKIP_NEXT',
                    value: null,
                    menuId: 'tt-group-playback-controls',
                    menuHeader: t('settings.options.groups.playbackControls'),
                    options: [
                        {
                            name: t('settings.options.videoPlayer.options.resumeFix'),
                            subtitle: t('settings.options.videoPlayer.options.resumeFixSubtitle'),
                            icon: 'TIMER',
                            value: 'enableResumeFix'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.instantSeek.title'),
                            icon: 'SKIP_NEXT',
                            value: null,
                            menuId: 'tt-instant-seek',
                            menuHeader: {
                                title: t('settings.options.videoPlayer.options.instantSeek.title'),
                                subtitle: t('settings.options.videoPlayer.options.instantSeek.subtitle')
                            },
                            options: [
                                {
                                    name: t('settings.options.videoPlayer.options.instantSeek.options.enable'),
                                    icon: 'SKIP_NEXT',
                                    value: 'enableInstantSeek'
                                },
                                {
                                    name: t('settings.options.videoPlayer.options.instantSeek.options.delay.title'),
                                    icon: 'TIMER',
                                    value: null,
                                    menuId: 'tt-instant-seek-delay',
                                    menuHeader: {
                                        title: t('settings.options.videoPlayer.options.instantSeek.options.delay.title'),
                                        subtitle: t('settings.options.videoPlayer.options.instantSeek.options.delay.subtitle')
                                    },
                                    options: [250, 500, 750, 1000, 1500].map((ms) => {
                                        return {
                                            name: t('settings.options.videoPlayer.options.instantSeek.options.delay.value', { ms }),
                                            key: 'instantSeekDelayMs',
                                            value: ms
                                        };
                                    })
                                }
                            ]
                        },
                        {
                            name: t('settings.options.videoPlayer.options.speedSettings.title'),
                            icon: 'SLOW_MOTION_VIDEO',
                            value: null,
                            menuId: 'tt-speed-settings-increments',
                            menuHeader: {
                                title: t('settings.options.videoPlayer.options.speedSettings.title'),
                                subtitle: t('settings.options.videoPlayer.options.speedSettings.subtitle')
                            },
                            options: [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5].map((increment) => {
                                return {
                                    name: `${increment}x`,
                                    key: 'speedSettingsIncrement',
                                    value: increment
                                }
                            })
                        },
                        {
                            name: t('settings.options.misc.options.jumpToPercentage'),
                            value: 'enableJumpToPercentage'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.stopAtPlaylistEnd'),
                            icon: 'PLAYLISTS',
                            value: 'enableStopAtPlaylistEnd'
                        }
                    ]
                },
                {
                    name: t('settings.options.videoPlayer.options.patching.title'),
                    icon: 'SETTINGS',
                    value: null,
                    menuId: 'tt-video-player-ui-patching',
                    options: [
                        {
                            name: t('settings.options.videoPlayer.options.patching.options.enableVPUIPatching'),
                            icon: 'SETTINGS',
                            value: 'enablePatchingVideoPlayer'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.patching.options.previousNextBtns'),
                            icon: 'SKIP_NEXT',
                            value: 'enablePreviousNextButtons'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.patching.options.showSuperThxBtn'),
                            icon: 'MONEY_HEART',
                            value: 'enableSuperThanksButton'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.patching.options.showAIAskBtn'),
                            icon: 'HELP',
                            value: 'enableAIAskButton'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.patching.options.showSpeedCtrlBtn'),
                            icon: 'SLOW_MOTION_VIDEO',
                            value: 'enableSpeedControlsButton'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.patching.options.addMPBtn'),
                            icon: 'CLEAR_COOKIES',
                            value: 'enableMPButton'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.patching.options.swapMPWithPIP'),
                            icon: 'CLEAR_COOKIES',
                            value: 'enableSwapMPWithPIP'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.hidePlayerButtons.title'),
                            icon: 'VISIBILITY_OFF',
                            value: null,
                            menuId: 'tt-player-buttons-hide',
                            menuHeader: {
                                title: t('settings.options.videoPlayer.options.hidePlayerButtons.title'),
                                subtitle: t('settings.options.videoPlayer.options.hidePlayerButtons.subtitle')
                            },
                            options: [
                                {
                                    name: t('settings.options.videoPlayer.options.hidePlayerButtons.options.join'),
                                    icon: 'MONEY_HAND',
                                    value: 'hidePlayerJoinButton'
                                },
                                {
                                    name: t('settings.options.videoPlayer.options.hidePlayerButtons.options.subscribe'),
                                    icon: 'SUBSCRIPTIONS',
                                    value: 'hidePlayerSubscribeButton'
                                },
                                {
                                    name: t('settings.options.videoPlayer.options.hidePlayerButtons.options.thumbs'),
                                    icon: 'STAR',
                                    value: 'hidePlayerThumbsButtons'
                                },
                                {
                                    name: t('settings.options.videoPlayer.options.hidePlayerButtons.options.save'),
                                    icon: 'BOOKMARK_BORDER',
                                    value: 'hidePlayerSaveButton'
                                },
                                {
                                    name: t('settings.options.videoPlayer.options.hidePlayerButtons.options.comments'),
                                    icon: 'COMMENT',
                                    value: 'hidePlayerCommentsButton'
                                },
                                {
                                    name: t('settings.options.videoPlayer.options.hidePlayerButtons.options.about'),
                                    icon: 'HELP',
                                    value: 'hidePlayerAboutButton'
                                },
                                {
                                    name: t('settings.options.videoPlayer.options.hidePlayerButtons.options.previous'),
                                    icon: 'SKIP_PREVIOUS',
                                    value: 'hidePlayerPreviousButton'
                                },
                                {
                                    name: t('settings.options.videoPlayer.options.hidePlayerButtons.options.next'),
                                    icon: 'SKIP_NEXT',
                                    value: 'hidePlayerNextButton'
                                }
                            ]
                        },
                        {
                            name: t('settings.options.videoPlayer.options.remainingTime'),
                            icon: 'TIMER',
                            value: 'enableRemainingTime'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.finishTime'),
                            icon: 'TIMER',
                            value: 'enableFinishTime'
                        },
                        {
                            name: t('settings.options.misc.options.endScreenCards'),

                            icon: 'VISIBILITY_OFF',
                            value: 'enableHideEndScreenCards'
                        },
                        {
                            name: t('settings.options.videoPlayer.options.hideRelatedVideosPlayer'),
                            subtitle: t('settings.options.videoPlayer.options.hideRelatedVideosPlayerSubtitle'),
                            icon: 'VISIBILITY_OFF',
                            value: 'hideRelatedVideosPlayer'
                        }
                    ]
                },
                {
                    name: t('settings.options.subtitles.title'),
                    icon: 'TRANSLATE',
                    value: null,
                    options: [
                        {
                            name: t('settings.options.subtitles.options.showLocalSubtitle'),
                            value: 'enableShowUserLanguage'
                        },
                        {
                            name: t('settings.options.subtitles.options.showHiddenSubtitles'),
                            value: 'enableShowOtherLanguages'
                        },
                        {
                            name: t('settings.options.subtitles.options.stopForcedSubtitles'),
                            value: 'enableStopForcedSubtitles'
                        },
                        {
                            name: t('settings.options.subtitles.options.persistCaptionStyle'),
                            value: 'enableCaptionStylePersistence'
                        }
                    ]
                },
                {
                    name: t('settings.options.misc.options.youThereRenderer'),
                    icon: 'HELP',
                    value: 'enableYouThereRenderer'
                },
                {
                    name: t('settings.options.uiSettings.options.unwedgePlayer'),
                    icon: 'SLOW_MOTION_VIDEO',
                    value: 'enablePlaybackUnwedge'
                }
            ]
        },
        {
            name: t('settings.options.groups.filters'),
            icon: 'VISIBILITY_OFF',
            value: null,
            menuId: 'tt-group-filters',
            menuHeader: t('settings.options.groups.filters'),
            options: [
                {
                    name: t('settings.options.uiSettings.options.hideWatchedVideos.title'),
                    icon: 'VISIBILITY_OFF',
                    value: null,
                    menuId: 'tt-hide-watched-videos-settings',
                    options: [
                        {
                            name: t('settings.options.uiSettings.options.hideWatchedVideos.options.enableHideWatchedVideos'),
                            icon: 'VISIBILITY_OFF',
                            value: 'enableHideWatchedVideos'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideWatchedVideos.options.hideWatchedVideosFromHistory'),
                            icon: 'TIMER',
                            value: 'hideWatchedVideosFromHistory'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideWatchedVideos.options.watchedVideosThreshold.title'),
                            value: null,
                            menuId: 'tt-hide-watched-videos-threshold',
                            menuHeader: {
                                title: t('settings.options.uiSettings.options.hideWatchedVideos.options.watchedVideosThreshold.title'),
                                subtitle: t('settings.options.uiSettings.options.hideWatchedVideos.options.watchedVideosThreshold.subtitle')
                            },
                            options: [0, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((percent) => {
                                return {
                                    name: `${percent}%`,
                                    key: 'hideWatchedVideosThreshold',
                                    value: percent
                                }
                            })
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideWatchedVideos.options.setPagesToHideWatchedVideos'),
                            value: null,
                            arrayToEdit: 'hideWatchedVideosPages',
                            menuId: 'tt-hide-watched-videos-pages',
                            options: [
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.search'), icon: 'SEARCH', value: 'search' },
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.home'), icon: 'WHAT_TO_WATCH', value: 'home' },
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.music'), icon: 'YOUTUBE_MUSIC', value: 'music' },
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.gaming'), icon: 'GAMING', value: 'gaming' },
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.subscriptions'), icon: 'SUBSCRIPTIONS', value: 'subscriptions' },
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.channel'), icon: 'ACCOUNT_CIRCLE', value: 'channel' },
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.library'), icon: 'TAB_LIBRARY', value: 'library' },
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.playlist'), icon: 'PLAY_ARROW', value: 'playlist' },
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.history'), icon: 'TIMER', value: 'history' },
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.more'), icon: 'TAB_MORE', value: 'more' },
                                { name: t('settings.options.uiSettings.options.hideWatchedVideos.options.pages.watch'), icon: 'PLAY_ARROW', value: 'watch' }
                            ]
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideWatchedVideos.options.exemptions.title'),
                            icon: 'STAR',
                            value: null,
                            action: {
                                customAction: {
                                    action: 'SHOW_HIDE_WATCHED_EXEMPTIONS'
                                }
                            }
                        }
                    ]
                },
                {
                    name: t('settings.options.misc.options.shorts'),
                    icon: 'YOUTUBE_SHORTS_FILL_24',
                    value: 'enableShorts'
                },
                {
                    name: t('settings.options.groups.videoTypes'),
                    icon: 'PRIVACY_UNLISTED',
                    value: null,
                    menuId: 'tt-group-video-types',
                    menuHeader: t('settings.options.groups.videoTypes'),
                    options: [
                        {
                            name: t('settings.options.uiSettings.options.hideMembersOnlyVideos'),
                            icon: null,
                            value: 'hideMembersOnlyVideos'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hidePaidVideos'),
                            icon: null,
                            value: 'hidePaidVideos'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideFreeWithAdsVideos'),
                            icon: null,
                            value: 'hideFreeWithAdsVideos'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideDuplicateVideos'),
                            icon: 'PRIVACY_UNLISTED',
                            value: 'hideDuplicateVideos'
                        },
                        {
                            name: t('settings.options.uiSettings.options.keywordHider'),
                            icon: null,
                            value: 'enableKeywordHider'
                        }
                    ]
                },
                {
                    name: t('settings.options.groups.channels'),
                    icon: 'PERSON',
                    value: null,
                    menuId: 'tt-group-channels',
                    menuHeader: t('settings.options.groups.channels'),
                    options: [
                        {
                            name: t('settings.options.uiSettings.options.hiddenChannels.title'),
                            icon: 'PERSON',
                            value: null,
                            action: {
                                customAction: {
                                    action: 'SHOW_HIDDEN_CHANNELS'
                                }
                            }
                        },
                        {
                            name: t('settings.options.uiSettings.options.subscriptionChannelFilter.title'),
                            icon: 'SUBSCRIPTIONS',
                            value: null,
                            action: {
                                customAction: {
                                    action: 'SHOW_SUBSCRIPTION_CHANNEL_FILTER'
                                }
                            }
                        }
                    ]
                },
                {
                    name: t('settings.options.groups.shelves'),
                    icon: 'LIST',
                    value: null,
                    menuId: 'tt-group-shelves',
                    menuHeader: t('settings.options.groups.shelves'),
                    options: [
                        {
                            name: t('settings.options.uiSettings.options.hideAggregateShelf'),
                            icon: null,
                            value: 'hideAggregateShelf'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideChannelShelves'),
                            icon: null,
                            value: 'hideChannelShelves'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideMusicShelf'),
                            icon: null,
                            value: 'hideMusicShelf'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideSurveys'),
                            icon: null,
                            value: 'hideSurveys'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hidePremiumShelves'),
                            icon: null,
                            value: 'hidePremiumShelves'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideHomeAlerts'),
                            icon: null,
                            value: 'hideHomeAlerts'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hiddenPlaylists.title'),
                            icon: 'VISIBILITY_OFF',
                            value: null,
                            menuId: 'tt-hidden-special-playlists',
                            options: [
                                {
                                    name: t('settings.options.uiSettings.options.hiddenPlaylists.shelves.title'),
                                    icon: 'TAB_LIBRARY',
                                    value: null,
                                    arrayToEdit: 'hiddenSpecialPlaylistShelves',
                                    menuId: 'tt-hidden-special-playlist-shelves',
                                    options: [
                                        { name: t('settings.options.uiSettings.options.hiddenPlaylists.options.likedVideos'), icon: 'STAR', value: 'LL' },
                                        { name: t('settings.options.uiSettings.options.hiddenPlaylists.options.watchLater'), icon: 'PLAY_CIRCLE', value: 'WL' }
                                    ]
                                },
                                {
                                    name: t('settings.options.uiSettings.options.hiddenPlaylists.tiles.title'),
                                    icon: 'PLAY_ARROW',
                                    value: null,
                                    arrayToEdit: 'hiddenSpecialPlaylistTiles',
                                    menuId: 'tt-hidden-special-playlist-tiles',
                                    options: [
                                        { name: t('settings.options.uiSettings.options.hiddenPlaylists.options.likedVideos'), icon: 'STAR', value: 'LL' },
                                        { name: t('settings.options.uiSettings.options.hiddenPlaylists.options.watchLater'), icon: 'PLAY_CIRCLE', value: 'WL' }
                                    ]
                                }
                            ]
                        }
                    ]
                }
            ]
        },
        {
            name: t('settings.options.groups.appearance'),
            icon: 'TV',
            value: null,
            menuId: 'tt-group-appearance',
            menuHeader: t('settings.options.groups.appearance'),
            options: [
                {
                    name: t('settings.options.groups.thumbnails'),
                    icon: 'VIDEO_QUALITY',
                    value: null,
                    menuId: 'tt-group-thumbnails',
                    menuHeader: t('settings.options.groups.thumbnails'),
                    options: [
                        {
                            name: t('settings.options.misc.options.hqThumbnails'),
                            icon: 'VIDEO_QUALITY',
                            value: 'enableHqThumbnails'
                        },
                        {
                            name: t('settings.options.uiSettings.options.disableEnlargingThumbnails'),
                            icon: null,
                            value: 'disableEnlargingThumbnails'
                        },
                        {
                            name: t('settings.options.uiSettings.options.enableShrinkingThumbnails'),
                            icon: null,
                            value: 'enableShrinkingThumbnails'
                        },
                        {
                            name: t('settings.options.misc.options.videoPreviews'),
                            value: 'enablePreviews'
                        },
                        {
                            name: t('settings.options.dearrow.title'),
                            icon: 'VISIBILITY_OFF',
                            value: null,
                            menuHeader: {
                                title: t('settings.options.dearrow.title'),
                                subtitle: 'https://dearrow.ajay.app/'
                            },
                            options: [
                                {
                                    name: t('settings.options.dearrow.options.enableDA'),

                                    icon: 'VISIBILITY_OFF',
                                    value: 'enableDeArrow'
                                },
                                {
                                    name: t('settings.options.dearrow.options.enableDAThumbnails'),
                                    icon: 'TV',
                                    value: 'enableDeArrowThumbnails'
                                }
                            ]
                        }
                    ]
                },
                {
                    name: t('settings.options.groups.tileInfo'),
                    icon: 'STAR',
                    value: null,
                    menuId: 'tt-group-tile-info',
                    menuHeader: t('settings.options.groups.tileInfo'),
                    options: [
                        {
                            name: t('settings.options.uiSettings.options.hideViewCounts'),
                            icon: null,
                            value: 'hideViewCounts'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideQualityBadges'),
                            icon: null,
                            value: 'hideQualityBadges'
                        },
                        {
                            name: t('settings.options.uiSettings.options.returnYoutubeDislike'),
                            icon: 'STAR',
                            value: 'enableReturnYoutubeDislike'
                        }
                    ]
                },
                {
                    name: t('settings.options.uiSettings.options.clock.title'),
                    value: null,
                    icon: 'TIMER',
                    menuId: 'tt-clock-settings',
                    menuHeader: {
                        title: t('settings.options.uiSettings.options.clock.title'),
                        subtitle: t('settings.options.uiSettings.options.clock.subtitle')
                    },
                    options: [
                        {
                            name: t('settings.options.uiSettings.options.clock.options.enableClock'),
                            icon: 'TIMER',
                            value: 'enableClock'
                        },
                        {
                            name: t('settings.options.uiSettings.options.clock.options.isClock12HourFormat'),
                            icon: 'TIMER',
                            value: 'isClock12HourFormat'
                        },
                        {
                            name: t('settings.options.uiSettings.options.clock.options.clockShowSeconds'),
                            icon: 'TIMER',
                            value: 'clockShowSeconds'
                        },
                        {
                            name: t('settings.options.uiSettings.options.clock.options.clockHideWhenVideoPlaying'),
                            icon: 'EYE_OFF',
                            value: 'clockHideWhenVideoPlaying'
                        }
                    ]
                },
                {
                    name: t('settings.options.uiSettings.options.screenDimming.title'),
                    icon: 'EYE_OFF',
                    value: null,
                    menuId: 'tt-screen-dimming-settings',
                    options: [
                        {
                            name: t('settings.options.uiSettings.options.screenDimming.options.enableScreenDimming'),
                            icon: 'EYE_OFF',
                            value: 'enableScreenDimming'
                        },
                        {
                            name: t('settings.options.uiSettings.options.screenDimming.options.dimmingTimeout.title'),
                            icon: 'TIMER',
                            value: null,
                            menuId: 'tt-dimming-timeout',
                            menuHeader: {
                                title: t('settings.options.uiSettings.options.screenDimming.options.dimmingTimeout.title'),
                                subtitle: t('settings.options.uiSettings.options.screenDimming.options.dimmingTimeout.subtitle')
                            },
                            options: [10, 20, 30, 60, 120, 180, 240, 300].map((seconds) => {
                                const title = seconds >= 60 ? t(`settings.options.time.minute${seconds / 60 > 1 ? 's' : ''}`, { count: seconds / 60 }) : t('settings.options.time.seconds', { count: seconds });
                                return {
                                    name: title,
                                    key: 'dimmingTimeout',
                                    value: seconds
                                }
                            })
                        },
                        {
                            name: t('settings.options.uiSettings.options.screenDimming.options.dimmingOpacity.title'),
                            icon: 'LENS_BLUE',
                            value: null,
                            menuId: 'tt-dimming-opacity',
                            menuHeader: {
                                title: t('settings.options.uiSettings.options.screenDimming.options.dimmingOpacity.title'),
                                subtitle: t('settings.options.uiSettings.options.screenDimming.options.dimmingOpacity.subtitle')
                            },
                            options: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0].map((opacity) => {
                                return {
                                    name: `${Math.round(opacity * 100)}%`,
                                    key: 'dimmingOpacity',
                                    value: opacity
                                }
                            })
                        }
                    ]
                },
                {
                    name: t('settings.options.misc.options.fixUI'),
                    icon: 'STAR',
                    value: 'enableFixedUI'
                }
            ]
        },
        {
            name: t('settings.options.groups.navigation'),
            icon: 'LIST',
            value: null,
            menuId: 'tt-group-navigation',
            menuHeader: t('settings.options.groups.navigation'),
            options: [
                configRead('enableRecentSearches') ? {
                    name: t('recentSearches.title'),
                    icon: 'SEARCH',
                    value: null,
                    action: {
                        customAction: {
                            action: 'SHOW_RECENT_SEARCHES'
                        }
                    }
                } : null,
                {
                    name: t('recentSearches.remember'),
                    subtitle: t('recentSearches.rememberSubtitle'),
                    icon: 'SEARCH_HISTORY',
                    value: 'enableRecentSearches'
                },
                {
                    name: t('settings.options.groups.sidebar'),
                    icon: 'LIST',
                    value: null,
                    menuId: 'tt-group-sidebar',
                    menuHeader: t('settings.options.groups.sidebar'),
                    options: [
                        {
                            // The list of entries is now built from the live /guide
                            // response instead of a hardcoded set of icon names, so it
                            // matches whatever the account actually has, in the user's
                            // own language (upstream 2f2c567).
                            name: t('settings.options.uiSettings.options.disableSidebarContents.title'),
                            icon: 'LIST',
                            value: null,
                            action: {
                                customAction: {
                                    action: 'SHOW_GUIDE_SETTINGS',
                                    parameters: 'disabledSidebarContents'
                                }
                            }
                        },
                        {
                            name: t('settings.options.uiSettings.options.sortSidebarContents.title'),
                            icon: 'LIST',
                            value: null,
                            action: {
                                customAction: {
                                    action: 'SHOW_GUIDE_SETTINGS',
                                    parameters: 'sortSidebarContents'
                                }
                            }
                        },
                        {
                            name: t('settings.options.uiSettings.options.disableChannelsOnSidebar'),
                            value: 'disableChannelsOnSidebar'
                        },
                        {
                            name: t('settings.options.uiSettings.options.hideAccountOnSidebar'),
                            icon: 'PERSON',
                            value: 'hideAccountOnSidebar'
                        },
                        {
                            name: t('settings.options.uiSettings.options.sortSubscriptionsByAlphabet'),
                            icon: 'SUBSCRIPTIONS',
                            value: 'sortSubscriptionsByAlphabet'
                        }
                    ]
                },
                {
                    name: t('settings.options.uiSettings.options.libraryTabs.title'),
                    icon: 'TAB_LIBRARY',
                    value: null,
                    arrayToEdit: 'hiddenLibraryTabIds',
                    menuId: 'tt-hidden-library-tabs',
                    options: LIBRARY_TABS_DATA.map(d => ({ name: t(d.nameKey), icon: d.icon, value: d.value }))
                },
                {
                    name: t('settings.options.groups.startup'),
                    icon: 'TV',
                    value: null,
                    menuId: 'tt-group-startup',
                    menuHeader: t('settings.options.groups.startup'),
                    options: [
                        {
                            name: t('settings.options.uiSettings.options.launchToOnStartup.title'),
                            icon: 'TV',
                            value: null,
                            menuId: 'tt-launch-to-on-startup',
                            menuHeader: {
                                title: t('settings.options.uiSettings.options.launchToOnStartup.title'),
                                subtitle: t('settings.options.uiSettings.options.launchToOnStartup.subtitle')
                            },
                            options: [
                                { name: t('settings.options.uiSettings.options.nav.search'), icon: 'SEARCH', key: 'launchToOnStartup', value: JSON.stringify({ searchEndpoint: { query: '' } }) },
                                { name: t('settings.options.uiSettings.options.nav.home'), icon: 'WHAT_TO_WATCH', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FEtopics' } }) },
                                { name: t('settings.options.uiSettings.options.nav.sports'), icon: 'TROPHY', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FEtopics_sports' } }) },
                                { name: t('settings.options.uiSettings.options.nav.news'), icon: 'NEWS', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FEtopics_news' } }) },
                                { name: t('settings.options.uiSettings.options.nav.music'), icon: 'YOUTUBE_MUSIC', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FEtopics_music' } }) },
                                { name: t('settings.options.uiSettings.options.nav.podcasts'), icon: 'BROADCAST', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FEtopics_podcasts' } }) },
                                { name: t('settings.options.uiSettings.options.nav.moviesTV'), icon: 'CLAPPERBOARD', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FEtopics_movies' } }) },
                                { name: t('settings.options.uiSettings.options.nav.gaming'), icon: 'GAMING', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FEtopics_gaming' } }) },
                                { name: t('settings.options.uiSettings.options.nav.live'), icon: 'LIVE', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FEtopics_live' } }) },
                                { name: t('settings.options.uiSettings.options.nav.subscriptions'), icon: 'SUBSCRIPTIONS', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FEsubscriptions' } }) },
                                { name: t('settings.options.uiSettings.options.nav.library'), icon: 'TAB_LIBRARY', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FElibrary' } }) },
                                { name: t('settings.options.uiSettings.options.nav.more'), icon: 'TAB_MORE', key: 'launchToOnStartup', value: JSON.stringify({ browseEndpoint: { browseId: 'FEtopics_more' } }) }
                            ]
                        },
                        {
                            name: t('settings.options.misc.options.reloadHomeOnStartup'),
                            value: 'reloadHomeOnStartup'
                        },
                        {
                            name: t('settings.options.misc.options.ttWelcomeMsg'),
                            value: 'showWelcomeToast',
                        },
                        {
                            name: t('settings.options.misc.options.guestSignInReminder'),
                            value: 'enableSigninReminder'
                        },
                        {
                            name: t('settings.options.misc.options.reloadOnResume'),
                            value: 'enableReloadOnResume'
                        },
                        {
                            name: t('settings.options.misc.options.whosWatching.title'),
                            icon: 'ACCOUNT_CIRCLE',
                            menuId: 'tt-whos-watching-menu-settings',
                            value: null,
                            options: [
                                {
                                    name: t('settings.options.misc.options.whosWatching.options.enableWW'),
                                    value: 'enableWhoIsWatchingMenu'
                                },
                                {
                                    name: t('settings.options.misc.options.whosWatching.options.permaEnableWW'),
                                    value: 'permanentlyEnableWhoIsWatchingMenu'
                                },
                                {
                                    name: t('settings.options.misc.options.whosWatching.options.enableWWOnExit'),
                                    value: 'enableWhosWatchingMenuOnAppExit'
                                }
                            ]
                        }
                    ]
                },
                {
                    // TizenTube's row on the TV home bar (homeBarPreview.js). Standalone
                    // app only, and only TVs up to 2021 draw it.
                    name: t('settings.options.uiSettings.options.homeBarPreview.title'),
                    icon: 'TV',
                    value: null,
                    menuId: 'tt-home-bar-preview',
                    menuHeader: {
                        title: t('settings.options.uiSettings.options.homeBarPreview.title'),
                        subtitle: t('settings.options.uiSettings.options.homeBarPreview.subtitle')
                    },
                    options: [
                        {
                            name: t('settings.options.uiSettings.options.homeBarPreview.options.enable'),
                            icon: 'TV',
                            value: 'homeBarPreviewEnabled'
                        },
                        {
                            name: t('settings.options.uiSettings.options.homeBarPreview.options.history.title'),
                            icon: 'PLAY_ARROW',
                            value: null,
                            menuId: 'tt-home-bar-preview-history',
                            menuHeader: {
                                title: t('settings.options.uiSettings.options.homeBarPreview.options.history.title'),
                                subtitle: t('settings.options.uiSettings.options.homeBarPreview.options.history.subtitle')
                            },
                            options: [0, 1, 2, 3, 5].map((n) => {
                                return {
                                    name: n === 0 ? t('settings.options.uiSettings.options.homeBarPreview.off') : String(n),
                                    key: 'homeBarPreviewHistoryCount',
                                    value: n
                                }
                            })
                        },
                        {
                            name: t('settings.options.uiSettings.options.homeBarPreview.options.playlists.title'),
                            icon: 'PLAYLISTS',
                            value: null,
                            menuId: 'tt-home-bar-preview-playlists',
                            menuHeader: {
                                title: t('settings.options.uiSettings.options.homeBarPreview.options.playlists.title'),
                                subtitle: t('settings.options.uiSettings.options.homeBarPreview.options.playlists.subtitle')
                            },
                            options: [0, 1, 2, 3, 4, 5].map((n) => {
                                return {
                                    name: n === 0 ? t('settings.options.uiSettings.options.homeBarPreview.off') : String(n),
                                    key: 'homeBarPreviewPlaylistCount',
                                    value: n
                                }
                            })
                        },
                        {
                            name: t('settings.options.uiSettings.options.homeBarPreview.options.subscriptions.title'),
                            icon: 'SUBSCRIPTIONS',
                            value: null,
                            menuId: 'tt-home-bar-preview-subscriptions',
                            menuHeader: {
                                title: t('settings.options.uiSettings.options.homeBarPreview.options.subscriptions.title'),
                                subtitle: t('settings.options.uiSettings.options.homeBarPreview.options.subscriptions.subtitle')
                            },
                            options: [0, 2, 4, 6, 8, 10].map((n) => {
                                return {
                                    name: n === 0 ? t('settings.options.uiSettings.options.homeBarPreview.off') : String(n),
                                    key: 'homeBarPreviewSubscriptionCount',
                                    value: n
                                }
                            })
                        }
                    ]
                }
            ]
        },
        {
            name: t('settings.options.groups.remote'),
            icon: 'PRIVACY_UNLISTED',
            value: null,
            menuId: 'tt-group-remote',
            menuHeader: t('settings.options.groups.remote'),
            options: [
                {
                    // Its own menu: the long-press rows belong together.
                    name: t('settings.options.misc.options.longPressMenu.title'),
                    icon: 'PRIVACY_UNLISTED',
                    menuId: 'tt-long-press-menu-settings',
                    value: null,
                    options: [
                        {
                            name: t('settings.options.misc.options.longPress'),
                            value: 'enableLongPress'
                        },
                        {
                            name: t('settings.options.misc.options.longPressMenu.visible.title'),
                            icon: 'LIST',
                            value: null,
                            action: {
                                customAction: {
                                    action: 'SHOW_LONGPRESS_MENU_SETTINGS',
                                    parameters: 'longPressMenuHidden'
                                }
                            }
                        },
                        {
                            name: t('settings.options.misc.options.longPressMenu.sort.title'),
                            icon: 'LIST',
                            value: null,
                            action: {
                                customAction: {
                                    action: 'SHOW_LONGPRESS_MENU_SETTINGS',
                                    parameters: 'longPressMenuOrder'
                                }
                            }
                        },
                        {
                            name: t('settings.options.misc.options.longPressMenu.showPlaylists'),
                            value: 'longPressShowPlaylists'
                        },
                        {
                            name: t('settings.options.misc.options.longPressMenu.playlists.title'),
                            icon: 'LIST',
                            value: null,
                            action: {
                                customAction: {
                                    action: 'SHOW_LONGPRESS_PLAYLISTS'
                                }
                            }
                        },
                        {
                            name: t('settings.options.misc.options.longPressMenu.playlistOrder.title'),
                            icon: 'LIST',
                            value: null,
                            action: {
                                customAction: {
                                    action: 'SHOW_LONGPRESS_PLAYLIST_ORDER'
                                }
                            }
                        }
                    ]
                },
                {
                    name: t('settings.options.misc.options.bixbyMicFix'),
                    icon: 'BROADCAST',
                    value: 'enableBixbyMicFix'
                }
            ]
        },
        {
            name: t('settings.options.groups.diagnostics'),
            icon: 'BUG_REPORT',
            value: null,
            menuId: 'tt-group-diagnostics',
            menuHeader: t('settings.options.groups.diagnostics'),
            options: [
                {
                    // Reported: the three outputs and the three options that apply
                    // to all of them sat side by side under Sonstiges, and the
                    // options were inside the debug console's own submenu as though
                    // they belonged to it. Verbosity, the category list and the
                    // subscriptions-shelf diagnostic govern every output, so they
                    // belong a level up, beside the outputs rather than inside one.
                    name: t('settings.options.misc.options.logging.title'),
                    icon: 'TEXT_BOX',
                    value: null,
                    menuId: 'tt-logging-settings',
                    options: [
                        {
                            name: t('settings.options.misc.options.debugConsole.title'),
                            icon: 'BUG_REPORT',
                            value: null,
                            menuId: 'tt-debug-console-settings',
                            options: [
                                {
                                    name: t('settings.options.misc.options.debugConsole.enable'),
                                    icon: 'BUG_REPORT',
                                    value: 'enableDebugConsole'
                                },
                                {
                                    name: t('settings.options.misc.options.debugConsole.enableLogging'),
                                    icon: 'TEXT_BOX',
                                    value: 'enableDebugLogging'
                                },
                                {
                                    name: t('settings.options.misc.options.debugConsole.position'),
                                    value: null,
                                    menuId: 'tt-debug-console-position',
                                    options: [
                                        { name: t('settings.options.misc.options.debugConsole.positions.topLeft'), key: 'debugConsolePosition', value: 'top-left' },
                                        { name: t('settings.options.misc.options.debugConsole.positions.topRight'), key: 'debugConsolePosition', value: 'top-right' },
                                        { name: t('settings.options.misc.options.debugConsole.positions.bottomLeft'), key: 'debugConsolePosition', value: 'bottom-left' },
                                        { name: t('settings.options.misc.options.debugConsole.positions.bottomRight'), key: 'debugConsolePosition', value: 'bottom-right' },
                                        { name: t('settings.options.misc.options.debugConsole.positions.center'), key: 'debugConsolePosition', value: 'center' }
                                    ]
                                },
                                {
                                    name: t('settings.options.misc.options.debugConsole.height'),
                                    value: null,
                                    menuId: 'tt-debug-console-height',
                                    options: [300, 400, 500, 600, 700, 800, 1054].map((height) => {
                                        return {
                                            name: `${height}px`,
                                            key: 'debugConsoleHeight',
                                            value: height
                                        }
                                    })
                                },
                            ]
                        },
                        {
                            name: t('settings.options.misc.options.syslog.title'),
                            icon: 'SEND',
                            value: null,
                            menuId: 'tt-syslog-settings',
                            subtitle: t('settings.options.misc.options.syslog.receiverSubtitle', {
                                host: configRead('syslogHost') || t('settings.options.misc.options.syslog.receiverNotSet'),
                                port: configRead('syslogPort')
                            }),
                            options: [
                                {
                                    name: t('settings.options.misc.options.syslog.enable'),
                                    icon: 'PHONELINK',
                                    value: 'syslogEnabled'
                                },
                                {
                                    // Its own address, deliberately separate from the log
                                    // server's: a syslog daemon rarely lives on the same
                                    // machine as the PC receiver script.
                                    name: t('settings.options.misc.options.syslog.host'),
                                    subtitle: () => configRead('syslogHost') || t('settings.options.misc.options.syslog.receiverNotSet'),
                                    icon: 'LOCATION_POINT',
                                    customAction: {
                                        action: 'NUMERIC_EDITOR_SHOW',
                                        parameters: {
                                            configKey: 'syslogHost',
                                            kind: 'ipv4',
                                            title: t('settings.options.misc.options.syslog.host')
                                        }
                                    }
                                },
                                {
                                    name: t('settings.options.misc.options.syslog.port'),
                                    subtitle: () => String(configRead('syslogPort') || ''),
                                    icon: 'PHONELINK',
                                    customAction: {
                                        action: 'NUMERIC_EDITOR_SHOW',
                                        parameters: {
                                            configKey: 'syslogPort',
                                            kind: 'port',
                                            title: t('settings.options.misc.options.syslog.port')
                                        }
                                    }
                                },
                                {
                                    name: t('settings.options.misc.options.syslog.test'),
                                    subtitle: t('settings.options.misc.options.syslog.testSubtitle'),
                                    icon: 'SEND',
                                    customAction: {
                                        action: 'SYSLOG_TEST'
                                    }
                                }
                            ]
                        },
                        {
                            name: t('settings.options.misc.options.logServer.title'),
                            icon: 'SEND',
                            value: null,
                            menuId: 'tt-log-server-settings',
                            subtitle: t('settings.options.misc.options.logServer.receiverSubtitle', {
                                host: configRead('logServerHost') || t('settings.options.misc.options.logServer.receiverNotSet'),
                                port: configRead('logServerPort')
                            }),
                            options: [
                                {
                                    name: t('settings.options.misc.options.logServer.enable'),
                                    icon: 'PHONELINK',
                                    value: 'logServerEnabled'
                                },
                                {
                                    name: t('settings.options.misc.options.logServer.host'),
                                    subtitle: () => configRead('logServerHost') || t('settings.options.misc.options.logServer.receiverNotSet'),
                                    icon: 'LOCATION_POINT',
                                    customAction: {
                                        action: 'NUMERIC_EDITOR_SHOW',
                                        parameters: {
                                            configKey: 'logServerHost',
                                            kind: 'ipv4',
                                            title: t('settings.options.misc.options.logServer.host')
                                        }
                                    }
                                },
                                {
                                    name: t('settings.options.misc.options.logServer.port'),
                                    subtitle: () => String(configRead('logServerPort') || ''),
                                    icon: 'PHONELINK',
                                    customAction: {
                                        action: 'NUMERIC_EDITOR_SHOW',
                                        parameters: {
                                            configKey: 'logServerPort',
                                            kind: 'port',
                                            title: t('settings.options.misc.options.logServer.port')
                                        }
                                    }
                                },
                                {
                                    name: t('settings.options.misc.options.logServer.test'),
                                    subtitle: t('settings.options.misc.options.logServer.testSubtitle'),
                                    icon: 'SEND',
                                    customAction: {
                                        action: 'LOG_SERVER_TEST_PING'
                                    }
                                }
                            ]
                        },
                        {
                            // Standalone only: a page on the LAN (port 8098)
                            // with the live log and, if allowed, a JS console.
                            name: t('settings.options.misc.options.remoteAccess.title'),
                            icon: 'BROADCAST',
                            value: null,
                            menuId: 'tt-remote-access-settings',
                            subtitle: remoteAccessSubtitle(),
                            options: [
                                {
                                    name: t('settings.options.misc.options.remoteAccess.enable'),
                                    icon: 'PHONELINK',
                                    value: 'enableRemoteAccess'
                                },
                                {
                                    name: t('settings.options.misc.options.remoteAccess.show'),
                                    subtitle: () => remoteAccessSubtitle(),
                                    icon: 'OPEN_IN_NEW',
                                    customAction: {
                                        action: 'REMOTE_ACCESS_SHOW'
                                    }
                                },
                                {
                                    name: t('settings.options.misc.options.remoteAccess.eval'),
                                    subtitle: t('settings.options.misc.options.remoteAccess.evalSubtitle'),
                                    icon: 'BUG_REPORT',
                                    value: 'enableRemoteEval'
                                },
                                {
                                    name: t('settings.options.misc.options.remoteAccess.newPin'),
                                    subtitle: t('settings.options.misc.options.remoteAccess.newPinSubtitle'),
                                    icon: 'PRIVACY_UNLISTED',
                                    customAction: {
                                        action: 'REMOTE_ACCESS_NEW_PIN'
                                    }
                                }
                            ]
                        },
                        {
                            name: t('settings.options.misc.options.logging.verbosity.title'),
                            icon: 'TEXT_BOX',
                            value: null,
                            menuId: 'tt-log-verbosity',
                            menuHeader: {
                                title: t('settings.options.misc.options.logging.verbosity.title'),
                                subtitle: t('settings.options.misc.options.logging.verbosity.subtitle')
                            },
                            options: [
                                { name: t('settings.options.misc.options.logging.verbosity.basic'), key: 'logVerbosity', value: 'basic' },
                                { name: t('settings.options.misc.options.logging.verbosity.detailed'), key: 'logVerbosity', value: 'detailed' }
                            ]
                        },
                        {
                            name: t('settings.options.misc.options.logging.categories.title'),
                            icon: 'BUG_REPORT',
                            value: null,
                            arrayToEdit: 'logCategories',
                            menuId: 'tt-log-categories',
                            menuHeader: {
                                title: t('settings.options.misc.options.logging.categories.title'),
                                subtitle: t('settings.options.misc.options.logging.categories.subtitle')
                            },
                            options: [
                                { name: t('settings.options.misc.options.logging.categories.nav'), icon: 'WHAT_TO_WATCH', value: 'nav' },
                                { name: t('settings.options.misc.options.logging.categories.ads'), icon: 'DOLLAR_SIGN', value: 'ads' },
                                { name: t('settings.options.misc.options.logging.categories.shorts'), icon: 'YOUTUBE_SHORTS_FILL_24', value: 'shorts' },
                                { name: t('settings.options.misc.options.logging.categories.watched'), icon: 'VISIBILITY_OFF', value: 'watched' },
                                { name: t('settings.options.misc.options.logging.categories.playlist'), icon: 'PLAYLISTS', value: 'playlist' },
                                { name: t('settings.options.misc.options.logging.categories.filters'), icon: 'PRIVACY_UNLISTED', value: 'filters' },
                                { name: t('settings.options.misc.options.logging.categories.shelves'), icon: 'LIST', value: 'shelves' },
                                { name: t('settings.options.misc.options.logging.categories.thumbs'), icon: 'VIDEO_QUALITY', value: 'thumbs' },
                                { name: t('settings.options.misc.options.logging.categories.player'), icon: 'PLAY_CIRCLE', value: 'player' },
                                { name: t('settings.options.misc.options.logging.categories.sponsorblock'), icon: 'MONEY_HAND', value: 'sponsorblock' },
                                { name: t('settings.options.misc.options.logging.categories.playbackDiag'), icon: 'SLOW_MOTION_VIDEO', value: 'playbackDiag' },
                                { name: t('settings.options.misc.options.logging.categories.subsShelf'), icon: 'SUBSCRIPTIONS', value: 'subsShelf' },
                                { name: t('settings.options.misc.options.logging.categories.other'), icon: 'TEXT_BOX', value: 'other' }
                            ]
                        }
                    ]
                },
                {
                    name: t('settings.options.misc.options.internalsCheck.title'),
                    subtitle: t('settings.options.misc.options.internalsCheck.subtitle'),
                    icon: 'BUG_REPORT',
                    value: 'enableInternalsCheck'
                }
            ]
        },
        window.h5vcc && window.h5vcc.tizentube ?
            {
                name: t('settings.options.updater.title'),
                icon: 'SYSTEM_UPDATE',
                value: null,
                menuHeader: {
                    title: t('settings.options.updater.title'),
                    subtitle: t('settings.options.updater.menuSubtitle')
                },
                subtitle:  t('settings.options.updater.versionSubtitle', { version: window.h5vcc.tizentube.GetVersion() }),
                options: [
                    buttonItem(
                        { title: t('settings.options.updater.options.checkForUpdates') },
                        { icon: 'SYSTEM_UPDATE' },
                        [
                            {
                                customAction: {
                                    action: 'CHECK_FOR_UPDATES',
                                }
                            }
                        ]
                    ),
                    {
                        name: t('settings.options.updater.options.checkForUpdatesOnStartup'),
                        icon: 'SYSTEM_UPDATE',
                        value: 'enableUpdater'
                    }
                ]
            } : null,
        {
            name: t('settings.options.groups.about'),
            icon: 'HELP',
            value: null,
            menuId: 'tt-group-about',
            menuHeader: t('settings.options.groups.about'),
            options: [
                {
                    name: t('settings.supportTT.title'),
                    icon: 'MONEY_HEART',
                    value: null,
                    options: {
                        title: t('settings.supportTT.title'),
                        subtitle: t('settings.supportTT.subtitle'),
                        content: scrollPaneRenderer([
                            overlayMessageRenderer(t('settings.supportTT.content.1')),
                            overlayMessageRenderer(t('settings.supportTT.content.2')),
                            overlayMessageRenderer(t('settings.supportTT.content.3')),
                            overlayMessageRenderer(t('settings.supportTT.content.4')),
                            overlayMessageRenderer(t('settings.supportTT.content.5')),
                            overlayMessageRenderer(t('settings.supportTT.content.6'))
                        ])
                    }
                },
                {
                    name: t('settings.options.socialMedia.title'),
                    icon: 'PRIVACY_UNLISTED',
                    value: null,
                    options: [
                        {
                            name: 'GitHub',
                            link: 'https://github.com/reisxd/TizenTube',
                        },
                        {
                            name: 'YouTube',
                            link: 'https://www.youtube.com/@tizenbrew',
                        },
                        {
                            name: 'Discord',
                            link: 'https://discord.gg/m2P7v8Y2qR',
                        },
                        {
                            name: 'Telegram (Announcements)',
                            link: 'https://t.me/tizentubecobaltofficial',
                        },
                        {
                            name: 'Telegram (Group)',
                            link: 'https://t.me/tizentubeofficial',
                        },
                        {
                            name: 'Website',
                            link: 'https://tizentube.6513006.xyz',
                        },
                        {
                            name: 'Buy Me A Coffee',
                            link: 'https://www.buymeacoffee.com/reisxd',
                        },
                        {
                            name: 'GitHub Sponsors',
                            link: 'https:///github.com/sponsors/reisxd',
                        }
                    ].map((option) => {
                        if (!qrcodes[option.name]) {
                            const qr = qrcode.qrcode(6, 'H');
                            qr.addData(option.link);
                            qr.make();

                            const qrDataImgTag = qr.createImgTag(8, 8);
                            const qrDataUrl = qrDataImgTag.match(/src="([^"]+)"/)[1];
                            qrcodes[option.name] = qrDataUrl;
                        }
                        return {
                            name: option.name,
                            icon: 'OPEN_IN_NEW',
                            value: null,
                            options: {
                                title: option.name,
                                subtitle: option.link,
                                content: overlayPanelItemListRenderer([
                                    overlayMessageRenderer(t('settings.options.socialMedia.qrCodeScanMessage', { name: option.name })),
                                    QrCodeRenderer(qrcodes[option.name])
                                ])
                            }
                        }
                    })
                }
            ]
        }
    ];

    const buttons = [];

    let index = 0;
    for (const setting of settings) {
        if (!setting) continue;
        const currentVal = setting.value ? configRead(setting.value) : null;
        buttons.push(
            buttonItem(
                { title: setting.name, subtitle: resolveSubtitle(setting.subtitle) },
                {
                    icon: setting.icon ? setting.icon : 'CHEVRON_DOWN',
                    secondaryIcon:
                        currentVal === null ? 'CHEVRON_RIGHT' : currentVal ? 'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK'
                },
                currentVal !== null
                    ? [
                        {
                            setClientSettingEndpoint: {
                                settingDatas: [
                                    {
                                        clientSettingEnum: {
                                            item: setting.value
                                        },
                                        boolValue: !configRead(setting.value)
                                    }
                                ]
                            }
                        },
                        {
                            customAction: {
                                action: 'SETTINGS_UPDATE',
                                parameters: [index]
                            }
                        }
                    ]
                    : [
                        {
                            customAction: {
                                action: 'OPTIONS_SHOW',
                                parameters: {
                                    options: setting.options,
                                    selectedIndex: 0,
                                    update: setting.options?.title ? 'customUI' : false,
                                    menuId: setting.menuId,
                                    arrayToEdit: setting.arrayToEdit,
                                    menuHeader: setting.menuHeader,
                                    action: setting.action
                                }
                            }
                        }
                    ]
            )
        );
        index++;
    }

    showModal(
        {
            title: t('settings.ttSettings.title'),
            subtitle: `${versionText}\n${t('settings.ttSettings.madeByText')}`
        },
        overlayPanelItemListRenderer(buttons, parameters && parameters.length > 0 ? parameters[0] : 0),
        'tt-settings',
        update
    );
}

export function optionShow(parameters, update) {
    if (update === 'customUI') {
        const option = parameters.options;
        showModal(
            {
                title: option.title,
                subtitle: resolveSubtitle(option.subtitle)
            },
            option.content,
            'tt-settings-support',
            false
        );
        return;
    }
    // Settings entries can delegate to a custom action instead of rendering a
    // static option list — used by the sidebar entries, whose contents are
    // fetched live rather than declared here.
    if (parameters.action) {
        return resolveCommand(parameters.action);
    }

    const buttons = [];

    // An entry with no options and no action has nothing to show; bail instead
    // of throwing partway through building the modal.
    if (!Array.isArray(parameters.options)) {
        console.warn('[settings] optionShow called with no options and no action', parameters.menuId);
        return;
    }

    // Check if this is the legacy sponsorBlockManualSkips (array-based) or new boolean-based options
    const isArrayBasedOptions = parameters.arrayToEdit !== undefined;

    if (isArrayBasedOptions) {
        // Legacy handling for sponsorBlockManualSkips
        const value = configRead(parameters.arrayToEdit);
        for (const option of parameters.options) {
            buttons.push(
                buttonItem(
                    { title: option.name, subtitle: resolveSubtitle(option.subtitle) },
                    {
                        icon: option.icon ? option.icon : 'CHEVRON_DOWN',
                        secondaryIcon: value.includes(option.value) ? 'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK'
                    },
                    [
                        {
                            setClientSettingEndpoint: {
                                settingDatas: [
                                    {
                                        clientSettingEnum: {
                                            item: parameters.arrayToEdit
                                        },
                                        arrayValue: option.value
                                    }
                                ]
                            }
                        },
                        {
                            customAction: {
                                action: 'OPTIONS_SHOW',
                                parameters: {
                                    options: parameters.options,
                                    selectedIndex: parameters.options.indexOf(option),
                                    update: true,
                                    menuId: parameters.menuId,
                                    arrayToEdit: parameters.arrayToEdit,
                                    menuHeader: parameters.menuHeader,
                                    action: parameters.action
                                }
                            }
                        }
                    ]
                )
            );
        }
    } else {
        // New handling for boolean-based options (like subtitle localization)
        let index = 0;
        for (const option of parameters.options) {
            if (!option) continue;
            if (option.compactLinkRenderer) {
                buttons.push(option);
                index++;
                continue;
            }
            if (option.customAction) {
                buttons.push(
                    buttonItem(
                        { title: option.name, subtitle: resolveSubtitle(option.subtitle) },
                        { icon: option.icon ? option.icon : 'SEND' },
                        [{ customAction: option.customAction }]
                    )
                );
                index++;
                continue;
            }
            const isRadioChoice = option.key !== null && option.key !== undefined;
            const currentVal = option.value === null ? undefined : configRead(isRadioChoice ? option.key : option.value);
            buttons.push(
                buttonItem(
                    { title: option.name, subtitle: resolveSubtitle(option.subtitle) },
                    {
                        icon: option.icon ? option.icon : 'CHEVRON_DOWN',
                        secondaryIcon: isRadioChoice ? currentVal === option.value ? 'RADIO_BUTTON_CHECKED' : 'RADIO_BUTTON_UNCHECKED' : option.value === null ? 'CHEVRON_RIGHT' : currentVal ? 'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK'
                    },
                    option.value === null ? [
                        {
                            customAction: {
                                action: 'OPTIONS_SHOW',
                                parameters: {
                                    options: option.options,
                                    selectedIndex: 0,
                                    update: option.options?.title ? 'customUI' : false,
                                    menuId: option.menuId,
                                    arrayToEdit: option.arrayToEdit,
                                    menuHeader: option.menuHeader,
                                    // Nested entries can delegate to a custom action too — without
                                    // this, a sub-menu entry that has an `action` and no `options`
                                    // (the sidebar ones) reached optionShow with neither, and it
                                    // threw on `for (const option of undefined)`.
                                    action: option.action
                                }
                            }
                        }
                    ] : option.key !== null && option.key !== undefined ? [
                        {
                            setClientSettingEndpoint: {
                                settingDatas: [
                                    {
                                        clientSettingEnum: {
                                            item: option.key
                                        },
                                        stringValue: option.value
                                    }
                                ]
                            }
                        },
                        {
                            customAction: {
                                action: 'OPTIONS_SHOW',
                                parameters: {
                                    options: parameters.options,
                                    selectedIndex: index,
                                    update: parameters.options?.title ? 'customUI' : true,
                                    menuId: parameters.menuId,
                                    arrayToEdit: parameters.arrayToEdit,
                                    menuHeader: parameters.menuHeader,
                                    action: parameters.action
                                }
                            }
                        }
                    ] : [
                        {
                            setClientSettingEndpoint: {
                                settingDatas: [
                                    {
                                        clientSettingEnum: {
                                            item: option.value
                                        },
                                        boolValue: !currentVal
                                    }
                                ]
                            }
                        },
                        {
                            customAction: {
                                action: 'OPTIONS_SHOW',
                                parameters: {
                                    options: parameters.options,
                                    selectedIndex: index,
                                    update: parameters.options?.title ? 'customUI' : true,
                                    menuId: parameters.menuId,
                                    arrayToEdit: parameters.arrayToEdit,
                                    menuHeader: parameters.menuHeader,
                                    action: parameters.action
                                }
                            }
                        }
                    ]
                )
            );
            index++;
        }
    }

    showModal(parameters.menuHeader ? parameters.menuHeader : t('settings.ttSettings.title'), overlayPanelItemListRenderer(buttons, parameters.selectedIndex), parameters.menuId || 'tt-settings-options', update);
}

import { configRead } from '../config.js';
import { MenuServiceItemRenderer } from '../ui/ytUI.js';
import { longPressData, browseTileLongPressData, tagMenuItem, applyMenuPreferences } from '../ui/longPressMenu.js';
import { t } from 'i18next';
import { appendFileOnlyLog } from '../utils/log.js';
import { detectCurrentPage } from '../utils/page.js';
import {
  isLockupVideo,
  lockupVideoId,
  lockupWatchEndpoint,
  lockupTitle,
  lockupThumbnails,
  lockupSubtitle,
  lockupLongPressMenuItems,
  setLockupLongPress,
} from '../utils/lockupViewModel.js';

// ===== Not interested / Don't recommend channel (upstream 137ab52d) =====
//
// YouTube stopped embedding the feedback tokens in the long press menu. They
// now arrive as an engagement panel reference (panelId + params) that has to be
// fetched through /youtubei/v1/get_panel before the tokens can be used, which
// is why both entries simply vanished from the menu. Upstream's port of the
// SmartTube fix puts them back: the entries are added here, and the fetching
// and sending happen on click, in resolveCommand.js.

// Reported: neither feedback entry shows up. They are only added when the item
// carries the panel reference YouTube now sends instead of the tokens, so the
// question is where that reference sits — upstream reads exactly two places.
// This looks in those first and then searches the item, since a reference that
// moved one level is indistinguishable from one that is absent, and both end as
// a menu with nothing in it.
const FEEDBACK_SEARCH_DEPTH = 8;

function readPanelEndpoint(endpoint) {
  if (endpoint?.identifier?.tag && endpoint?.globalConfiguration?.params) {
    return { panelId: endpoint.identifier.tag, params: endpoint.globalConfiguration.params };
  }
  return null;
}

function findPanelAnywhere(node, depth) {
  if (!node || typeof node !== 'object' || depth > FEEDBACK_SEARCH_DEPTH) return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findPanelAnywhere(child, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  const direct = readPanelEndpoint(node.showEngagementPanelEndpoint);
  if (direct) return direct;
  for (const key of Object.keys(node)) {
    // Never follow an action's parameters: this fork's own entries keep a copy
    // of the whole video item there, panel reference included, which would make
    // every item look like it had one of its own.
    if (key === 'parameters') continue;
    const hit = findPanelAnywhere(node[key], depth + 1);
    if (hit) return hit;
  }
  return null;
}

// One line per distinct shape, so a capture shows whether the reference is
// there at all and where — the difference between "YouTube stopped sending it"
// and "we looked in the wrong place".
const _loggedFeedbackShapes = new Set();

function getFeedbackPanel(item) {
  const onLongPress = item?.tileRenderer
    ? item.tileRenderer.onLongPressCommand
    : item?.lockupViewModel?.rendererContext?.commandContext?.onLongPress;
  const known = readPanelEndpoint(onLongPress?.showEngagementPanelEndpoint)
    || readPanelEndpoint(onLongPress?.innertubeCommand?.showEngagementPanelEndpoint);
  const panel = known || findPanelAnywhere(item, 0);
  try {
    const shape = (item?.tileRenderer ? 'tile' : 'lockup')
      + '|' + Object.keys(onLongPress || {}).sort().join(',')
      + '|' + (known ? 'known' : panel ? 'searched' : 'none');
    if (!_loggedFeedbackShapes.has(shape) && _loggedFeedbackShapes.size < 20) {
      _loggedFeedbackShapes.add(shape);
      appendFileOnlyLog('addLongPress.feedbackPanel', {
        where: known ? 'onLongPressCommand' : panel ? 'elsewhere in the item' : 'not found',
        itemShape: item?.tileRenderer ? 'tileRenderer' : 'lockupViewModel',
        longPressKeys: Object.keys(onLongPress || {}),
      });
    }
  } catch (_) { }
  return panel;
}
// Whether the menu already offers feedback, from either source.
//
// Two differences from upstream here, both of which only show up in this fork.
// Upstream looks for a feedback TOKEN, but the entries restored below carry no
// token — the panel is fetched on click — so a second pass over the same item
// added them a second time. And it searches the whole endpoint, while this
// fork's own entries (Add to Queue, Go To Channel) embed a copy of the entire
// video item in their parameters; that copy can contain a token of its own, and
// finding it suppressed the real entries entirely.
function menuHasFeedbackItems(menuItems) {
  if (!Array.isArray(menuItems)) return false;
  return menuItems.some((menuItem) => {
    const endpoint = menuItem?.menuServiceItemRenderer?.serviceEndpoint
      || menuItem?.menuNavigationItemRenderer?.navigationEndpoint;
    if (!endpoint) return false;
    const action = endpoint.customAction?.action || endpoint.playlistEditEndpoint?.customAction?.action;
    if (action === 'NOT_INTERESTED' || action === 'DONT_RECOMMEND_CHANNEL') return true;
    return hasOwnFeedbackToken(endpoint, 0);
  });
}

// A token on the endpoint itself, never one inside an action's parameters.
function hasOwnFeedbackToken(value, depth) {
  if (!value || typeof value !== 'object' || depth > 8) return false;
  if (typeof value.feedbackToken === 'string') return true;
  for (const key of Object.keys(value)) {
    if (key === 'parameters') continue;
    if (hasOwnFeedbackToken(value[key], depth + 1)) return true;
  }
  return false;
}
function feedbackMenuItems(panel) {
  return [
    tagMenuItem('notInterested', MenuServiceItemRenderer(t('videoMenu.notInterested'), {
      clickTrackingParams: null,
      customAction: { action: 'NOT_INTERESTED', parameters: panel }
    })),
    tagMenuItem('dontRecommendChannel', MenuServiceItemRenderer(t('videoMenu.dontRecommendChannel'), {
      clickTrackingParams: null,
      customAction: { action: 'DONT_RECOMMEND_CHANNEL', parameters: panel }
    }))
  ];
}

// Restores the feedback entries and then applies the user's order and hiding.
// Called from every path that builds or extends a long press menu, which is why
// the preferences are applied here rather than in each of them: the feedback
// entries are appended after the menu is otherwise finished, so applying them
// any earlier would leave those two stuck at the end.
function finishLongPressMenu(item, menuItems) {
  try {
    const panel = getFeedbackPanel(item);
    if (panel && Array.isArray(menuItems) && !menuHasFeedbackItems(menuItems)) {
      for (const feedbackItem of feedbackMenuItems(panel)) menuItems.push(feedbackItem);
    }
    applyMenuPreferences(menuItems);
  } catch (err) {
    appendFileOnlyLog('addLongPress.feedback.error', { message: err?.message || String(err) });
  }
}

let _lastLoggedNonVideoTileKeys = null;
let _lastLoggedNonTileKeySet = null;
// Once per page: the shape is what is worth knowing, not the count.
let _loggedTileWithoutLines = false;

/**
 * A playlist tile or a channel tile, told apart by what opens it.
 *
 * Both open with a browseEndpoint rather than a watchEndpoint, which is why
 * neither has ever been given a long press menu here. The id says which is
 * which: a channel's is UC…, a playlist's browse id is its playlist id with VL
 * in front, and Watch Later and Liked appear as plain WL and LL on the tile's
 * contentId.
 *
 * Both endpoint shapes seen on device are read. A capture from both TVs showed
 * non-video tiles arriving as either {clickTrackingParams, browseEndpoint} or
 * {clickTrackingParams, commandExecutorCommand} — channelShelfHider.js already
 * reads the second for the same reason.
 *
 * Anything else — a topic tile, a Shorts tile, FEsubscriptions — comes back
 * null and falls through to the existing handling untouched. Round topic tiles
 * ("Palworld – Thema") in particular must not be mistaken for channels, which
 * is why this keys on the id and not on the tile's round style.
 */
// Signatures of tiles already reported as rejected, so a shelf of a hundred
// tiles of the same shape logs once. Capped because the set is keyed partly on
// an id prefix and a long session should not be able to grow it without bound.
const _rejectedTiles = new Set();
const MAX_REJECTED_LOGGED = 40;

function noteRejectedTile(signature, payload) {
  if (_rejectedTiles.has(signature) || _rejectedTiles.size >= MAX_REJECTED_LOGGED) return;
  _rejectedTiles.add(signature);
  appendFileOnlyLog('addLongPress.browseTileRejected', payload);
}

function browseTileInfo(item) {
  const tile = item?.tileRenderer;
  if (!tile) return null;
  const select = tile.onSelectCommand;
  // A video is never one of these, and asking first is not just an early out.
  // The id falls back to contentId for tiles that carry it there, and a video's
  // contentId is its video id — an 11-character id that happens to begin with
  // VL would otherwise be read as a playlist and handed the wrong menu.
  if (select?.watchEndpoint || select?.reelWatchEndpoint) return null;
  const commands = select?.commandExecutorCommand?.commands;
  const browseId = select?.browseEndpoint?.browseId
    || (Array.isArray(commands) ? commands.map(c => c?.browseEndpoint?.browseId).find(Boolean) : null)
    || tile.contentId
    || '';
  const id = String(browseId).trim();
  if (!id) {
    // A tile with no browse id anywhere this looks. If the library's playlist
    // tiles turn out to be shaped differently from the ones that work, this is
    // the line that says so, and the select command's keys say where the id
    // went instead.
    noteRejectedTile('noid:' + Object.keys(select || {}).sort().join(','), {
      reason: 'noBrowseId',
      select: Object.keys(select || {}),
      nested: Array.isArray(commands) ? commands.map(c => Object.keys(c || {})[0] || '?') : null,
      style: tile.style || null,
      page: detectCurrentPage(),
    });
    return null;
  }
  const title = tile.metadata?.tileMetadataRenderer?.title?.simpleText || '';
  const thumbnails = tile.header?.tileHeaderRenderer?.thumbnail?.thumbnails || [];

  if (/^UC[\w-]{10,}$/.test(id)) return { kind: 'channel', id, title, thumbnails };
  // VL-prefixed, or the two special playlists as they appear on a tile.
  const upper = id.toUpperCase();
  if (/^VL./.test(upper) || upper === 'WL' || upper === 'LL') {
    return { kind: 'playlist', id, title, thumbnails };
  }
  // An id that is neither a channel nor a playlist by these rules. Mostly
  // topic and FE tiles, which is correct and expected — but if a library
  // playlist ever arrives with an unprefixed id, it lands here silently, and
  // the prefix alone is enough to recognise that without logging whole ids.
  noteRejectedTile('id:' + id.slice(0, 4), {
    reason: 'unrecognisedId',
    idPrefix: id.slice(0, 4),
    length: id.length,
    style: tile.style || null,
    page: detectCurrentPage(),
  });
  return null;
}

export function addLongPress(items) {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    try {
      // lockupViewModel items (search results) carry their long-press command
      // under rendererContext.commandContext instead of onLongPressCommand.
      if (isLockupVideo(item)) {
        const existingMenu = lockupLongPressMenuItems(item);
        if (existingMenu) {
          existingMenu.push(tagMenuItem('queue', MenuServiceItemRenderer(t('videoMenu.addToQueue'), { clickTrackingParams: null, playlistEditEndpoint: { customAction: { action: 'ADD_TO_QUEUE', parameters: item } } })));
          finishLongPressMenu(item, existingMenu);
          continue;
        }
        if (!configRead('enableLongPress')) continue;
        const watchEndpointData = lockupWatchEndpoint(item);
        const thumbnails = lockupThumbnails(item);
        const title = lockupTitle(item);
        if (!watchEndpointData || !thumbnails || !title) continue;
        // Lockup metadata rows are plain strings, not runs/simpleText nodes.
        const lockupData = longPressData({
          videoId: lockupVideoId(item),
          thumbnails,
          title,
          subtitle: lockupSubtitle(item) || '',
          watchEndpointData,
          item,
        });
        finishLongPressMenu(item, lockupData.showMenuCommand.menu.menuRenderer.items);
        setLockupLongPress(item, lockupData);
        continue;
      }
      if (!item?.tileRenderer) {
        // Diagnostic: the TILE_STYLE_YTLR_ROUND check found only channel
        // avatar tiles, not the reported promoted/sponsored tile — it very
        // likely uses a completely different top-level renderer key than
        // tileRenderer entirely (would explain why it's invisible to every
        // per-item function in this file, all of which only ever check
        // item.tileRenderer). Deduped by the item's own top-level key set
        // so it logs once per distinct renderer type seen, not once per
        // item.
        if (item && typeof item === 'object') {
          const itemKeySet = Object.keys(item).sort().join(',');
          if (itemKeySet !== _lastLoggedNonTileKeySet) {
            _lastLoggedNonTileKeySet = itemKeySet;
            appendFileOnlyLog('shelfItem.nonTileRenderer', { keys: Object.keys(item) });
          }
        }
        continue;
      }
      // A playlist or channel tile gets its own small menu, before the style
      // check: a channel avatar is a round tile, which that check turns away.
      // Only when the tile has no menu of its own — YouTube's own menu is left
      // alone here as everywhere else — and only when there is something to
      // put in it, so a tile never gains a menu that opens empty.
      if (configRead('enableLongPress') && !item.tileRenderer.onLongPressCommand) {
        const browseInfo = browseTileInfo(item);
        if (browseInfo) {
          const browseMenu = browseTileLongPressData(browseInfo);
          if (browseMenu) {
            item.tileRenderer.onLongPressCommand = browseMenu;
            // Reported: these menus attach — 110 playlist tiles in one
            // capture — and long pressing a playlist in the library still
            // shows nothing, while the same menu on a channel tile and the
            // video menu on a video both work. So the attachment is not the
            // question any more and the tile is. The style is the first
            // suspect, since the video path only ever ran for
            // TILE_STYLE_YTLR_DEFAULT and VERTICAL_LIST, and a capture has
            // shown library tiles in SQUARE and ROUND as well — a style whose
            // component never binds the gesture would look exactly like this.
            // Logged with the page and whether the thumbnail came through,
            // because an empty thumbnail is the other way the dialog could
            // fail to draw.
            appendFileOnlyLog('addLongPress.browseTile', {
              kind: browseInfo.kind,
              id: browseInfo.id,
              entries: browseMenu.showMenuCommand.menu.menuRenderer.items.length,
              // Which ones, not just how many. A count alone could not
              // distinguish a menu that was built short from one the user's
              // own long press settings had filtered, and that distinction
              // was the answer: entries reusing the video menu's ids were
              // being removed by its hidden list.
              ids: browseMenu.showMenuCommand.menu.menuRenderer.items.map((entry) => (entry && entry.__ttMenuId) || null),
              style: item.tileRenderer.style || null,
              page: detectCurrentPage(),
              thumbs: (browseInfo.thumbnails || []).length,
              select: Object.keys(item.tileRenderer.onSelectCommand || {}),
            });
          }
          continue;
        }
      }
      if (item.tileRenderer.style !== 'TILE_STYLE_YTLR_DEFAULT' && item.tileRenderer.style !== 'TILE_STYLE_YTLR_VERTICAL_LIST') {
        // Diagnostic: reported promoted/sponsored video tiles (label +
        // Watch button + 3-dot "hide ad" menu) embedded inside normal
        // shelves aren't handled anywhere in this file. An unusual tile
        // style here is a plausible signal for that — logging the shape
        // (not the full tile, to stay cheap) so the actual structure can
        // be seen on the next capture instead of guessing blind.
        appendFileOnlyLog('tile.unknownStyle', {
          style: item.tileRenderer.style,
          hasMenu: !!item.tileRenderer.onLongPressCommand,
          title: item.tileRenderer.metadata?.tileMetadataRenderer?.title?.simpleText || null,
          keys: Object.keys(item.tileRenderer),
        });
        continue;
      }
      if (item.tileRenderer.onLongPressCommand?.showMenuCommand) {
        item.tileRenderer.onLongPressCommand.showMenuCommand?.menu?.menuRenderer?.items?.push(tagMenuItem('queue', MenuServiceItemRenderer(t('videoMenu.addToQueue'), { clickTrackingParams: null, playlistEditEndpoint: { customAction: { action: 'ADD_TO_QUEUE', parameters: item } } })));
        finishLongPressMenu(item, item.tileRenderer.onLongPressCommand.showMenuCommand?.menu?.menuRenderer?.items);
        continue;
      }
      if (!configRead('enableLongPress')) continue;
      if (!item.tileRenderer?.metadata?.tileMetadataRenderer) continue;
      // Reported from History: a playlist tile was given the video menu.
      // A playlist opens with a browseEndpoint and has no watchEndpoint, so
      // every entry built from one acts on an id that is not a video. The
      // lockup branch above already refuses these; this one never did.
      if (!item.tileRenderer.onSelectCommand?.watchEndpoint) {
        const selectKeys = Object.keys(item.tileRenderer.onSelectCommand || {}).sort().join(',');
        if (selectKeys !== _lastLoggedNonVideoTileKeys) {
          _lastLoggedNonVideoTileKeys = selectKeys;
          appendFileOnlyLog('tile.notAVideo', { select: Object.keys(item.tileRenderer.onSelectCommand || {}) });
        }
        continue;
      }
      // Reached blind before, and some tiles carry no metadata lines at all:
      //
      //   addLongPress.item.error {"message":"Cannot read property '0' of undefined"}
      //
      // Six of those inside one second in a capture. The throw was caught and
      // the tile skipped, which was the right outcome, but it was reached by
      // way of an exception and a log line — and a log line emitted inside a
      // response costs this TV real time. Checking is cheaper than catching.
      const subtitleNode = item.tileRenderer.metadata.tileMetadataRenderer.lines?.[0]
        ?.lineRenderer?.items?.[0]?.lineItemRenderer?.text;
      if (!subtitleNode) {
        if (!_loggedTileWithoutLines) {
          _loggedTileWithoutLines = true;
          appendFileOnlyLog('tile.noMetadataLines', {
            style: item.tileRenderer.style || null,
            metadataKeys: Object.keys(item.tileRenderer.metadata.tileMetadataRenderer || {}),
          });
        }
        continue;
      }
      const subtitle = subtitleNode;
      const data = longPressData({ videoId: item.tileRenderer.contentId, thumbnails: item.tileRenderer.header.tileHeaderRenderer.thumbnail.thumbnails, title: item.tileRenderer.metadata.tileMetadataRenderer.title.simpleText, subtitle: subtitle.runs ? subtitle.runs[0].text : subtitle.simpleText, watchEndpointData: item.tileRenderer.onSelectCommand.watchEndpoint, item });
      finishLongPressMenu(item, data.showMenuCommand.menu.menuRenderer.items);
      item.tileRenderer.onLongPressCommand = data;
    } catch (error) { appendFileOnlyLog('addLongPress.item.error', { message: error?.message || String(error) }); }
  }
}

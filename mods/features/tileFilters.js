import { appendFileOnlyLog } from '../utils/log.js';
import { hideVideo } from './hideWatched.js';
import { filterShortsFromItems } from './shorts.js';
import { filterBadgedVideos } from './badgedVideoHider.js';
import { stripCountsFromItems } from './viewCountHider.js';
import { filterByKeyword } from './keywordHider.js';
import { filterHiddenChannels } from './channelHider.js';
import { filterHiddenSpecialPlaylistTiles } from './specialPlaylistHider.js';

/**
 * Every per-tile filter, registered once.
 *
 * adblock.js handles array-root and object-root responses separately, and each
 * place used to spell out its own copy of this chain. A filter missing from one
 * copy did nothing on that surface, without any error. Register it here and
 * both paths run it.
 *
 * Surfaces:
 *   shelf         a shelf's row, before DeArrow, long press and previews
 *   shelfLate     the same row afterwards, once _originalRowSize is recorded
 *   grid          a page or tab grid
 *   continuation  the next batch of a row, grid or playlist
 *   deep          the walk over the whole response (processTileArraysDeep)
 *
 * Entry:
 *   run(items, pageName)  returns the tiles to keep; one that only edits tiles
 *                         in place may return nothing
 *   on                    surfaces it runs on (default: DEFAULT_SURFACES)
 *   firstOn               surfaces where it runs ahead of the list order
 *   when(surface, page)   optional extra condition
 *
 * List order is run order. The `on` lists below record where each filter ran
 * when the copies were merged; they are not a recommendation. A new filter
 * should leave `on` out. The deep walk revisits tiles the other surfaces have
 * already filtered, so a filter must tolerate seeing a tile twice.
 */
const DEFAULT_SURFACES = ['shelf', 'grid', 'continuation', 'deep'];

const TILE_FILTERS = [
  // Not on 'deep': processTileArraysDeep calls hideVideo itself.
  { name: 'watched', run: hideVideo, on: ['shelfLate', 'grid', 'continuation'] },
  // Not on 'shelf': processShelves covers Shorts for every shelf type itself.
  { name: 'shorts', run: filterShortsFromItems, on: ['grid', 'continuation', 'deep'] },
  { name: 'badged', run: filterBadgedVideos, on: ['shelf', 'grid', 'continuation'] },
  { name: 'counts', run: stripCountsFromItems, on: ['shelf', 'grid', 'continuation'] },
  { name: 'keyword', run: filterByKeyword, on: ['shelf', 'grid', 'continuation'] },
  { name: 'channels', run: filterHiddenChannels, on: ['shelf', 'grid', 'continuation'] },
  {
    name: 'specialPlaylists',
    run: filterHiddenSpecialPlaylistTiles,
    on: ['shelf', 'grid'],
    firstOn: ['shelf'],
    when: (surface, pageName) => surface !== 'grid' || pageName === 'playlists',
  },
];

function filtersFor(surface) {
  const active = TILE_FILTERS.filter(f => (f.on || DEFAULT_SURFACES).includes(surface));
  const leads = f => !!f.firstOn && f.firstOn.includes(surface);
  return active.filter(leads).concat(active.filter(f => !leads(f)));
}

const FILTERS_BY_SURFACE = {};
for (const surface of DEFAULT_SURFACES.concat('shelfLate')) FILTERS_BY_SURFACE[surface] = filtersFor(surface);

/**
 * Runs the filters registered for a surface and returns the tiles to keep.
 * One filter throwing is logged and skipped, so the others still apply.
 */
export function runTileFilters(items, surface, pageName) {
  if (!Array.isArray(items)) return items;
  let kept = items;
  for (const filter of FILTERS_BY_SURFACE[surface]) {
    try {
      if (filter.when && !filter.when(surface, pageName)) continue;
      const result = filter.run(kept, pageName);
      if (Array.isArray(result)) kept = result;
    } catch (error) {
      appendFileOnlyLog('tileFilter.error', { filter: filter.name, surface, pageName, msg: String(error?.message || error) });
    }
  }
  return kept;
}

/** The deep walk's filter, in the (items, pageName) shape processTileArraysDeep calls. */
export function filterDeepTiles(items, pageName) {
  return runTileFilters(items, 'deep', pageName);
}

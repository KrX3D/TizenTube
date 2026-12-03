import { configRead } from '../config.js';
import { appendFileOnlyLog } from './hideWatched.js';

/**
 * hdr.js — "Allow HDR" setting (enableHdr, default on). Ported from upstream
 * reisxd/TizenTube#784.
 *
 * On many Tizen TVs HDR videos play much darker than in the stock YouTube app,
 * and YouTube TV offers no SDR choice: every quality menu entry is HDR. With
 * the setting off:
 *
 * 1. MediaSource.isTypeSupported answers false for HDR types, so the player
 *    does not ask for HDR streams.
 * 2. HDR video formats are removed from a player response's
 *    streamingData.adaptiveFormats, but only while at least one SDR video
 *    format is left, so a video never ends up with nothing to play. Audio
 *    formats are never touched.
 *
 * HDR is recognised by VP9 profile 2 (vp09.02 / vp9.2), PQ or HLG transfer
 * (smpte2084 / arib-std-b67, or .09.16. / .09.18. in a codec string),
 * BT.2020 colour info, or "HDR" in the quality label.
 *
 * The JSON.parse wrapper never returns early and always returns the parsed
 * value, so it composes with the other wrappers (see AGENTS.md).
 */

const HDR_TYPE = /vp0?9\.0?2|smpte2084|arib-std-b67|bt2020|\.09\.1[68]\./i;

function hdrAllowed() {
  return configRead('enableHdr') !== false;
}

export function isHdrFormat(format) {
  if (!format || typeof format !== 'object') return false;
  if (HDR_TYPE.test(format.mimeType || '')) return true;
  if (/HDR/i.test(format.qualityLabel || '')) return true;
  const color = format.colorInfo;
  if (color) {
    const info = `${color.primaries || ''} ${color.transferCharacteristics || ''}`;
    if (/BT2020|SMPTEST2084|ARIB_STD_B67/i.test(info)) return true;
  }
  return false;
}

function hookIsTypeSupported(MS) {
  if (!MS || typeof MS.isTypeSupported !== 'function' || MS.isTypeSupported._ttHdr) return;
  const orig = MS.isTypeSupported.bind(MS);
  const hooked = function (type) {
    if (!hdrAllowed() && HDR_TYPE.test(String(type))) return false;
    return orig(type);
  };
  hooked._ttHdr = true;
  MS.isTypeSupported = hooked;
}

const isVideoFormat = (f) => f && typeof f.mimeType === 'string' && f.mimeType.indexOf('video/') === 0;

function stripHdrFormats(playerResponse) {
  const streamingData = playerResponse?.streamingData;
  const formats = streamingData?.adaptiveFormats;
  if (!Array.isArray(formats)) return;
  const hdrCount = formats.filter((f) => isVideoFormat(f) && isHdrFormat(f)).length;
  if (!hdrCount) return;
  const hasSdrVideo = formats.some((f) => isVideoFormat(f) && !isHdrFormat(f));
  if (!hasSdrVideo) {
    appendFileOnlyLog('hdr.keptNoSdr', { videoId: playerResponse?.videoDetails?.videoId, hdrCount });
    return;
  }
  streamingData.adaptiveFormats = formats.filter((f) => !isVideoFormat(f) || !isHdrFormat(f));
  appendFileOnlyLog('hdr.removed', { videoId: playerResponse?.videoDetails?.videoId, hdrCount });
}

hookIsTypeSupported(window.MediaSource);
hookIsTypeSupported(window.WebKitMediaSource);

const origParse = JSON.parse;
JSON.parse = function () {
  const r = origParse.apply(this, arguments);
  try {
    if (r && typeof r === 'object' && !hdrAllowed()) {
      // Object-root player response, or one nested as playerResponse
      // (array-root watch responses carry it per entry).
      const roots = Array.isArray(r) ? r : [r];
      for (const root of roots) {
        if (!root || typeof root !== 'object') continue;
        stripHdrFormats(root);
        stripHdrFormats(root.playerResponse);
      }
    }
  } catch (err) {
    appendFileOnlyLog('hdr.error', { message: String(err && err.message || err) });
  }
  return r;
};

import { t } from 'i18next';
import { configRead, configWrite } from '../config.js';
import resolveCommand from '../resolveCommand.js';
import { showToast } from '../ui/ytUI.js';
import { appendFileOnlyLog } from '../utils/log.js';

/**
 * stopTimer.js — stop playback after a chosen time (Settings > Playback >
 * Stop timer). Picker modelled on upstream reisxd/TizenTube#803, without its
 * dimmed tiles and "does this video still fit" checks: those scan every tile
 * once a second, which the 5.5 TV has no room for.
 *
 * The timer is a point in time, so browsing, pauses and standby count. It is
 * kept in localStorage because waking the TV reloads the page
 * (resumeAfterSuspend.js). When it ends, the video is paused and held paused
 * until the user picks "keep watching" or "leave" on the end screen.
 *
 * Both screens are plain elements on <body>. Keys are taken on window in the
 * capture phase, ahead of the app, so neither depends on where the app thinks
 * the focus is.
 */

const STORE_KEY = 'ytaf-stop-timer';
const STEP_MIN = 10;
const MIN_MIN = 10;
const MAX_MIN = 1440;
const TICK_MS = 1000;
// Noticed later than this, the timer ended while the TV was off or asleep.
// Nobody was watching, so it is dropped instead of greeting the user with it.
const MISSED_MS = 60000;
// OK is ignored this long after a screen opens: the press that opened the
// picker, or one aimed at the player when the end screen came up.
const OK_GRACE_MS = 700;

const LEFT = 37, UP = 38, RIGHT = 39, DOWN = 40, ENTER = 13;
const BACK_KEYS = [27, 461, 10009];

let _endsAt = 0;
let _interval = null;
// The open screen: { done, root, openedAt, buttons: [{ el, run }], selected, ... }
let _screen = null;
let _heldKey = null;

function readStored() {
  try {
    return Number(window.localStorage.getItem(STORE_KEY)) || 0;
  } catch (_) {
    return 0;
  }
}

function setEndsAt(value) {
  _endsAt = value;
  try {
    if (value) window.localStorage.setItem(STORE_KEY, String(value));
    else window.localStorage.removeItem(STORE_KEY);
  } catch (_) { }
  if (_interval) clearInterval(_interval);
  _interval = value ? setInterval(tick, TICK_MS) : null;
}

function clock(timestamp) {
  const date = new Date(timestamp);
  const hours = date.getHours();
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (configRead('isClock12HourFormat')) return `${hours % 12 || 12}:${mm} ${hours < 12 ? 'AM' : 'PM'}`;
  return `${String(hours).padStart(2, '0')}:${mm}`;
}

function clampMinutes(value) {
  return Math.max(MIN_MIN, Math.min(MAX_MIN, Math.round(Number(value) / STEP_MIN) * STEP_MIN || 30));
}

function duration(minutes) {
  if (minutes < 60) return t('stopTimer.minutes', { minutes });
  return t('stopTimer.hours', { hours: Math.floor(minutes / 60), minutes: String(minutes % 60).padStart(2, '0') });
}

export function stopTimerSubtitle() {
  return _endsAt ? t('stopTimer.running', { time: clock(_endsAt) }) : t('stopTimer.off');
}

function pauseAll() {
  const videos = document.querySelectorAll('video');
  for (let i = 0; i < videos.length; i++) {
    if (!videos[i].paused) videos[i].pause();
  }
}

// Autoplay, a preview or a media key must not start anything behind the end screen.
function holdPaused(evt) {
  if (_screen && _screen.done && evt.target && evt.target.tagName === 'VIDEO') evt.target.pause();
}

function tick() {
  if (!_endsAt || Date.now() < _endsAt || document.visibilityState === 'hidden') return;
  const late = Date.now() - _endsAt;
  setEndsAt(0);
  if (late > MISSED_MS) {
    appendFileOnlyLog('stopTimer.missed', { lateMs: late });
    return;
  }
  const video = document.querySelector('video');
  const wasPlaying = !!video && !video.paused;
  appendFileOnlyLog('stopTimer.ended', { wasPlaying });
  openScreen(true, wasPlaying);
  pauseAll();
}

function add(parent, tag, style, text) {
  const el = document.createElement(tag);
  el.style.cssText = style;
  if (text) el.textContent = text;
  parent.appendChild(el);
  return el;
}

function openScreen(done, resumeVideo) {
  closeScreen();
  // Sized in pixels: Samsung's Cobalt gives absolute elements their content's
  // height (#803).
  const root = add(document.body, 'div', 'position:absolute;top:0;left:0;z-index:99999;background-color:rgba(0,0,0,.85);' +
    `width:${window.innerWidth}px;height:${window.innerHeight}px;`);
  root.id = 'tt-stop-timer';
  // Screen Off hides the children of <body> and shows them again on a key
  // press by dropping their inline display. Stay dark with them; the flex
  // layout sits one level down so that does not break it.
  if (window.__ttScreenOffAt) root.style.setProperty('display', 'none', 'important');
  const center = add(root, 'div', 'display:flex;align-items:center;justify-content:center;width:100%;height:100%;');
  const box = add(center, 'div', 'width:36em;padding:2.5em 3em;background-color:#212121;color:#fff;border-radius:1.5em;' +
    `text-align:center;line-height:1.2;font-size:${Math.min(window.innerWidth / 80, window.innerHeight / 45)}px;`);
  add(box, 'div', 'font-size:2em;font-weight:600;', t(done ? 'stopTimer.ended' : 'stopTimer.title'));

  _screen = { done, root, openedAt: Date.now(), buttons: [], selected: 0 };
  if (done) {
    add(box, 'div', 'padding:1.2em 0 2em;color:#aaa;font-size:1.2em;', t('stopTimer.endedText'));
  } else {
    addDial(box);
  }

  const row = add(box, 'div', 'display:flex;justify-content:center;');
  const addButton = (label, run) => {
    const el = add(row, 'div', 'margin:0 .5em;padding:.7em 1.6em;border-radius:2em;font-size:1.3em;font-weight:600;', label);
    _screen.buttons.push({ el, run });
  };
  if (done) {
    addButton(t('stopTimer.keepWatching'), () => keepWatching(resumeVideo));
    addButton(t('stopTimer.leave'), leave);
  } else {
    addButton(t('stopTimer.start'), start);
    if (_endsAt) addButton(t('stopTimer.turnOff'), turnOff);
  }
  update();
}

function addDial(box) {
  const row = add(box, 'div', 'display:flex;align-items:center;justify-content:center;padding-top:2em;');
  const column = (label) => {
    const col = add(row, 'div', 'width:10em;');
    add(col, 'div', 'font-size:1.15em;color:#aaa;margin-bottom:.4em;', label);
    return add(col, 'div', 'font-size:1.65em;font-weight:500;');
  };
  const arrow = 'width:.85em;height:.85em;margin:0 auto;border-top:.2em solid #aaa;border-left:.2em solid #aaa;transform:rotate(';
  _screen.minutes = clampMinutes(configRead('stopTimerMinutes'));
  _screen.now = column(t('stopTimer.now'));
  const dial = add(row, 'div', 'width:14em;');
  add(dial, 'div', arrow + '45deg);');
  _screen.value = add(dial, 'div', 'font-size:2.6em;line-height:1.25;font-weight:600;margin:.25em 0;white-space:nowrap;');
  add(dial, 'div', arrow + '225deg);');
  _screen.end = column(t('stopTimer.stopsAt'));
  add(box, 'div', 'padding:1.5em 0;color:#aaa;font-size:1.1em;',
    t('stopTimer.hint') + (_endsAt ? ` · ${stopTimerSubtitle()}` : ''));
  _screen.clockInterval = setInterval(update, TICK_MS);
}

function update() {
  if (!_screen) return;
  if (!_screen.done) {
    _screen.now.textContent = clock(Date.now());
    _screen.value.textContent = duration(_screen.minutes);
    _screen.end.textContent = clock(Date.now() + _screen.minutes * 60000);
  }
  _screen.buttons.forEach((button, i) => {
    button.el.style.backgroundColor = i === _screen.selected ? '#fff' : '#3f3f3f';
    button.el.style.color = i === _screen.selected ? '#0f0f0f' : '#fff';
  });
}

function closeScreen() {
  if (!_screen) return;
  if (_screen.clockInterval) clearInterval(_screen.clockInterval);
  if (_screen.root.parentNode) _screen.root.parentNode.removeChild(_screen.root);
  _screen = null;
}

// The menu behind the picker still shows the old state, so it goes too.
function closeWithMenu() {
  closeScreen();
  resolveCommand({ signalAction: { signal: 'POPUP_BACK' } });
}

function start() {
  const minutes = _screen.minutes;
  configWrite('stopTimerMinutes', minutes);
  setEndsAt(Date.now() + minutes * 60000);
  appendFileOnlyLog('stopTimer.started', { minutes });
  closeWithMenu();
  showToast(t('stopTimer.title'), stopTimerSubtitle());
}

function turnOff() {
  setEndsAt(0);
  appendFileOnlyLog('stopTimer.turnedOff', {});
  closeWithMenu();
  showToast(t('stopTimer.title'), t('stopTimer.off'));
}

function keepWatching(resumeVideo) {
  closeScreen();
  const video = document.querySelector('video');
  if (!resumeVideo || !video) return;
  const playing = video.play();
  if (playing && playing.catch) playing.catch(() => { });
}

function leave() {
  closeScreen();
  resolveCommand({ signalAction: { signal: 'EXIT_APP' } });
}

export function showStopTimer() {
  openScreen(false);
}

function onKeyDown(evt) {
  // With the screen off, the first key only turns it back on (screenOff.js).
  if (!_screen || window.__ttScreenOffAt) return;
  const code = evt.keyCode;
  evt.preventDefault();
  evt.stopImmediatePropagation();
  _heldKey = code;
  if (code === LEFT || code === RIGHT) {
    _screen.selected = Math.max(0, Math.min(_screen.buttons.length - 1, _screen.selected + (code === RIGHT ? 1 : -1)));
    update();
  } else if (!_screen.done && (code === UP || code === DOWN)) {
    _screen.minutes = clampMinutes(_screen.minutes + (code === UP ? STEP_MIN : -STEP_MIN));
    update();
  } else if (code === ENTER) {
    if (!evt.repeat && Date.now() - _screen.openedAt > OK_GRACE_MS) _screen.buttons[_screen.selected].run();
  } else if (BACK_KEYS.indexOf(code) !== -1) {
    if (_screen.done) _screen.buttons[0].run();
    else closeScreen();
  }
}

// The release of a key this module took, also after the screen has closed: the
// app must not act on a release whose press it never saw.
function onKeyUp(evt) {
  if (_heldKey === null || evt.keyCode !== _heldKey) return;
  _heldKey = null;
  evt.preventDefault();
  evt.stopImmediatePropagation();
}

window.addEventListener('keydown', onKeyDown, true);
window.addEventListener('keyup', onKeyUp, true);
document.addEventListener('play', holdPaused, true);
document.addEventListener('playing', holdPaused, true);

const stored = readStored();
if (stored) setEndsAt(stored);

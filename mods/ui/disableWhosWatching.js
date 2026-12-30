import { configChangeEmitter, configRead } from '../config.js';
import { appendFileOnlyLog } from '../utils/log.js';

configChangeEmitter.addEventListener('configChange', (event) => {
    const { key, value } = event.detail;
    if (key === 'enableWhoIsWatchingMenu') {
        disableWhosWatching(value);
    } else if (key === 'permanentlyEnableWhoIsWatchingMenu') {
        disableWhosWatching(configRead('enableWhoIsWatchingMenu'));
    }
});

const ACTIONS_KEY = 'yt.leanback.default::recurring_actions';

let interval = null;

// Beyond which the screens have either appeared or not. Long enough to cover a
// slow launch, short enough that a viewer who gives up and closes the app has
// probably not done so yet.
const FIRING_WINDOW_MS = 30000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
let firingTimer = null;

// The keys this file writes, and therefore the ones whose movement says
// nothing about YouTube.
const OURS = [
    'startup-screen-account-selector-with-guest',
    'whos_watching_fullscreen_zero_accounts',
    'startup-screen-signed-out-welcome-back',
];

/** YouTube's stored actions, or null when missing or unreadable (first boot, reset). */
function readRecurringActions() {
    try {
        const stored = JSON.parse(localStorage[ACTIONS_KEY] || 'null');
        return stored?.data?.data ? stored : null;
    } catch (err) {
        console.warn('[disableWhosWatching] Failed to read/parse recurring_actions:', err);
        return null;
    }
}

/**
 * Set when our three screens last fired. YouTube keeps saving its own actions
 * into the same entry, so every write starts from what is stored now.
 */
function setLastFired(time) {
    const stored = readRecurringActions();
    if (!stored) return;
    for (const name of OURS) {
        if (stored.data.data[name]) stored.data.data[name].lastFired = time;
    }
    try {
        localStorage[ACTIONS_KEY] = JSON.stringify(stored);
    } catch (err) {
        console.warn('[disableWhosWatching] Failed to write recurring_actions:', err);
    }
}

/** Seconds since each action last fired, by name. */
function ageOf(data, names) {
    const out = {};
    const now = Date.now();
    for (let i = 0; i < names.length; i++) {
        const fired = data[names[i]] && data[names[i]].lastFired;
        out[names[i]] = (typeof fired === 'number' && isFinite(fired))
            ? Math.round((now - fired) / 1000)
            : null;
    }
    return out;
}

/**
 * Which actions fire while the app is starting.
 *
 * The map is re-read rather than watched: there is no event for it, and a
 * second reading answers the question a listener would.
 */
function watchForFiring(dataAtStartup) {
    if (firingTimer) return;
    const before = {};
    const names = Object.keys(dataAtStartup);
    // The three keys this file writes are left out of the comparison
    // altogether.
    //
    // The first capture of this reported all three as having "fired", seven
    // days into the future:
    //
    //   fired [{"action":"whos_watching_fullscreen_zero_accounts","atSec":608400},
    //          {"action":"startup-screen-signed-out-welcome-back","atSec":608400},
    //          {"action":"startup-screen-account-selector-with-guest","atSec":608400}]
    //
    // That is this file's own doing, seen from the outside: the snapshot was
    // taken before the pushes and the pushes then changed exactly those three.
    // The call now happens after them, which fixes the ordering — and these
    // three are skipped as well, because the permanent-enable path rewrites
    // them once a minute and no comparison can tell that from a real firing.
    // Their suppression is visible in agoSec being negative; it does not need
    // to be visible here too.
    for (let i = 0; i < names.length; i++) {
        const fired = dataAtStartup[names[i]] && dataAtStartup[names[i]].lastFired;
        before[names[i]] = typeof fired === 'number' ? fired : null;
    }
    const startedAt = Date.now();

    firingTimer = setTimeout(function () {
        firingTimer = null;
        try {
            const stored = readRecurringActions();
            if (!stored) return;
            const after = stored.data.data;
            const fired = [];
            const appeared = [];
            Object.keys(after).forEach(function (name) {
                const now = after[name] && after[name].lastFired;
                if (typeof now !== 'number') return;
                if (!(name in before)) {
                    appeared.push(name);
                    return;
                }
                if (OURS.indexOf(name) !== -1) return;
                if (before[name] !== now) {
                    // When it fired, relative to this launch, which is the
                    // number that lines it up against the screen appearing.
                    fired.push({ action: name, atSec: Math.round((now - startedAt) / 1000) });
                }
            });
            appendFileOnlyLog('whosWatching.fired', {
                withinSec: Math.round(FIRING_WINDOW_MS / 1000),
                // Empty means nothing fired in the window, which is itself the
                // answer on a launch that did not ask for a profile.
                fired: fired,
                // An action this TV had never recorded before, which a first
                // sighting of the failing path could well produce.
                newActions: appeared,
            });
        } catch (err) { }
    }, FIRING_WINDOW_MS);
    try { if (typeof firingTimer.unref === 'function') firingTimer.unref(); } catch (e) { }
}

function disableWhosWatching(value) {
    // Always restarted below when still wanted, so repeated calls cannot stack.
    if (interval) {
        clearInterval(interval);
        interval = null;
    }

    const shouldPermanentlyEnable = configRead('permanentlyEnableWhoIsWatchingMenu');
    const data = readRecurringActions()?.data.data || {};
    const now = Date.now();

    // Which startup screens this TV actually has, and which of them this code
    // knows about.
    //
    // Reported: powering the TV off on a page and starting it again goes
    // straight back in, but powering it off during a video asks for the
    // profile first. Three keys are pushed forward below and evidently none of
    // them governs that second path — but only when present, so a key
    // that is not there is skipped in silence and a key that is there under
    // another name is never touched at all. Either way the result is the same
    // screen and no explanation.
    //
    // Names only. These are the identifiers of YouTube's own startup
    // promotions; the values are timestamps and say nothing useful here.
    try {
        const present = Object.keys(data);
        appendFileOnlyLog('whosWatching.actions', {
            enabling: !!value,
            actions: present,
            // The ones this file reaches for and did not find, which is the
            // list to compare against anything new in `actions`.
            missing: OURS.filter(function (key) { return present.indexOf(key) === -1; }),
            // How long ago each one fired, so the list is not just names.
            // Relative seconds rather than the stored timestamps: an absolute
            // one is a precise record of when this TV gets used, and the
            // question only needs the gap. Negative means a time in the
            // future, which is this file's own doing.
            agoSec: ageOf(data, present),
        });
    } catch (err) { }

    if (!value) {
        // 7 days ahead is enough, as this runs every time the app launches.
        setLastFired(now + WEEK_MS);
        return;
    }
    if (shouldPermanentlyEnable) {
        // Long enough ago that YouTube always considers the screens due.
        setLastFired(now - WEEK_MS);
        interval = setInterval(() => setLastFired(now - WEEK_MS), 60 * 1000);
        return;
    }
    // Do nothing if the last fired action is less than 2 hours ago.
    const ago = now - data['startup-screen-account-selector-with-guest']?.lastFired;
    if (ago > 0 && ago < 2 * 60 * 60 * 1000) return;
    setLastFired(now);
}

/**
 * Watch for a firing after whatever this file was going to write.
 *
 * Separate from disableWhosWatching so the snapshot is taken once the pushes
 * are done, which is the whole correction: a snapshot from before them sees
 * them as YouTube firing three screens at once, seven days in the future.
 */
function watchAfterSettling() {
    try {
        const stored = readRecurringActions();
        if (!stored) return;
        const data = stored.data.data;
        // This function runs at module load, before the startup screens fire,
        // so what is read here describes the state they will fire from. The
        // one that produces the screen fires during startup, and the reading
        // thirty seconds later names it.
        //
        // Reported: powering off on a page resumes cleanly, powering off
        // during a video asks for the profile — and powering off during a
        // video and back on a few seconds later also resumes cleanly. So
        // whatever fires is time-dependent, which is what makes a before and
        // after worth having rather than a longer list of names.
        watchForFiring(data);
    } catch (err) { }
}

disableWhosWatching(configRead('enableWhoIsWatchingMenu'));
watchAfterSettling();
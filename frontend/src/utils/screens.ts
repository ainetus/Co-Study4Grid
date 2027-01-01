// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/**
 * Where the table windows (the action card's Table, Manual Selection,
 * Combine Actions) open — beside the app, the operator's preference
 * (`tables_beside_app`, on by default):
 *
 * 1. in the free part of the app's screen, when the app's window leaves one
 *    large enough (a large screen, the app not maximised) — the table window
 *    beside it, no question asked;
 * 2. else on another screen, when there is one: `screen.isExtended` tells a
 *    second screen apart without asking; its place comes from the Window
 *    Management API (`getScreenDetails`), which the browser asks the
 *    operator to allow once. Without it (refused, or a browser that has
 *    none) the table opens in a window of its own on the app's screen, to
 *    drag across;
 * 3. else floating over the diagrams.
 */

/** A screen's area free of the system's bars, in the desktop's px. */
export interface ScreenArea { left: number; top: number; width: number; height: number }

interface ScreenLike {
    availLeft: number; availTop: number; availWidth: number; availHeight: number;
    left?: number; top?: number; isPrimary?: boolean; label?: string;
}
interface ScreenDetailsLike { screens: ScreenLike[]; currentScreen: ScreenLike }

let besideApp = true;
/** The other screen's area, once read. */
let known: ScreenArea | null = null;

/** The Settings' choice, published by `useSettings`. */
export const setTablesBesideApp = (value: boolean): void => { besideApp = value; };
export const tablesBesideApp = (): boolean => besideApp;

/** The smallest free area a table window opens in beside the app. */
export const MIN_FREE_AREA = { width: 640, height: 420 };

/**
 * The largest part of the app's screen its window leaves free — the strip
 * left, right, above or below it — when large enough for a table window
 * (`MIN_FREE_AREA`); null when the app fills its screen (or near enough).
 * In the desktop's px, as `window.open` places a window.
 */
export const freeAreaBesideApp = (): ScreenArea | null => {
    const s = window.screen as Screen & { availLeft?: number; availTop?: number };
    const [sx, sy, sw, sh] = [s.availLeft ?? 0, s.availTop ?? 0, s.availWidth, s.availHeight];
    const [wx, wy, ww, wh] = [window.screenX, window.screenY, window.outerWidth, window.outerHeight];
    if (!sw || !sh || !ww || !wh) return null;
    const right = wx + ww;
    const bottom = wy + wh;
    const strips: ScreenArea[] = [
        { left: sx, top: sy, width: wx - sx, height: sh },
        { left: right, top: sy, width: sx + sw - right, height: sh },
        { left: sx, top: sy, width: sw, height: wy - sy },
        { left: sx, top: bottom, width: sw, height: sy + sh - bottom },
    ];
    return strips
        .filter(a => a.width >= MIN_FREE_AREA.width && a.height >= MIN_FREE_AREA.height)
        .reduce<ScreenArea | null>((best, a) => (best == null || a.width * a.height > best.width * best.height ? a : best), null);
};

/**
 * The screen a window is on, its area free of the system's bars: with the
 * window's place, all `freeAreaBesideApp` reads.
 */
export const screenOf = (win: Window) => {
    const s = win.screen as Screen & { availLeft?: number; availTop?: number };
    return { x: s.availLeft ?? 0, y: s.availTop ?? 0, width: s.availWidth, height: s.availHeight };
};

const SOME_LETTERS = 'Hamburgefonstiv 0123456789 %';
let lettersWidth = 0;

/**
 * How wide this machine writes a line of reference in the app's font, in px
 * at 100 px: with another font, the same page is laid out otherwise. Measured
 * once.
 */
export const measureLetters = (): number => {
    if (lettersWidth === 0) {
        const line = document.createElement('span');
        line.textContent = SOME_LETTERS;
        line.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font-size:100px';
        document.body.append(line);
        lettersWidth = Math.round(line.getBoundingClientRect().width);
        line.remove();
    }
    return lettersWidth;
};

/** What this machine draws the app with. Logged with the view a study opens in. */
export const appMachine = () => ({
    browser: navigator.userAgent,
    // A number field reads 0,95 in a French browser.
    language: navigator.language,
    letters: measureLetters(),
    reduced_motion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
});

const barsOf = new WeakMap<Window, { ratio: number; width: number }>();

/**
 * The room a scroll bar takes in `win`, in px: about 15 on Windows, none
 * where it lies over the page; less as the browser zooms in, when it is
 * measured again.
 */
export const scrollBarsOf = (win: Window): number => {
    const ratio = win.devicePixelRatio;
    const known = barsOf.get(win);
    if (known && known.ratio === ratio) return known.width;
    const area = win.document.createElement('div');
    area.style.cssText = 'position:absolute;visibility:hidden;overflow:scroll;width:50px;height:50px';
    win.document.body.append(area);
    const width = area.offsetWidth - area.clientWidth;
    area.remove();
    barsOf.set(win, { ratio, width });
    return width;
};

/** Whether the desktop spans more than one screen (no permission asked). */
export const hasOtherScreen = (): boolean =>
    (window.screen as Screen & { isExtended?: boolean }).isExtended === true;

/** The other screen's area if already read — synchronous, so a window can
 *  open there straight from the click that asked for it. */
export const knownOtherScreen = (): ScreenArea | null => known;

const sameScreen = (a: ScreenLike, b: ScreenLike) =>
    a === b || (a.left === b.left && a.top === b.top && a.availWidth === b.availWidth && a.availHeight === b.availHeight);

/** Read the other screen's area — asking the operator the first time.
 *  Null without a second screen or the permission. */
export const readOtherScreen = async (): Promise<ScreenArea | null> => {
    const get = (window as Window & { getScreenDetails?: () => Promise<ScreenDetailsLike> }).getScreenDetails;
    if (!hasOtherScreen() || !get) return null;
    try {
        const details = await get.call(window);
        const other = details.screens.find(s => !sameScreen(s, details.currentScreen));
        known = other ? { left: other.availLeft, top: other.availTop, width: other.availWidth, height: other.availHeight } : null;
    } catch {
        known = null;
    }
    return known;
};

/** Read the other screen at start when the browser already allows it — no
 *  question asked; a window can then open there at once. */
export const primeOtherScreen = async (): Promise<void> => {
    if (!hasOtherScreen() || !navigator.permissions?.query) return;
    for (const name of ['window-management', 'window-placement']) {
        try {
            const status = await navigator.permissions.query({ name: name as PermissionName });
            if (status.state === 'granted') await readOtherScreen();
            return;
        } catch { /* unknown name in this browser: try the older one */ }
    }
};

/** Popup window features placing it over `area` (or the browser's choice). */
export const popupFeatures = (area: ScreenArea | null, fallback: { width: number; height: number }): string => {
    const base = 'popup=yes,resizable=yes,scrollbars=yes';
    return area
        ? `${base},left=${area.left},top=${area.top},width=${area.width},height=${area.height}`
        : `${base},width=${fallback.width},height=${fallback.height}`;
};

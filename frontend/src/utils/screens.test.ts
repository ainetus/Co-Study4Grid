// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    appMachine, freeAreaBesideApp, hasOtherScreen, knownOtherScreen, measureLetters, popupFeatures, primeOtherScreen,
    readOtherScreen, screenOf, scrollBarsOf,
} from './screens';

const setExtended = (value: boolean | undefined) =>
    Object.defineProperty(window.screen, 'isExtended', { value, configurable: true });
const main = { availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1040, left: 0, top: 0 };
const side = { availLeft: -1280, availTop: 100, availWidth: 1280, availHeight: 984, left: -1280, top: 100 };

/** A 3840 × 2160 screen (taskbar at the bottom: 2110 free) and the app's window on it. */
const layout = (app: { x: number; y: number; w: number; h: number }) => {
    for (const [key, value] of Object.entries({ availLeft: 0, availTop: 0, availWidth: 3840, availHeight: 2110 })) {
        Object.defineProperty(window.screen, key, { value, configurable: true });
    }
    for (const [key, value] of Object.entries({ screenX: app.x, screenY: app.y, outerWidth: app.w, outerHeight: app.h })) {
        Object.defineProperty(window, key, { value, configurable: true });
    }
};

describe('freeAreaBesideApp', () => {
    it('is the largest strip of the screen the app leaves free', () => {
        layout({ x: 0, y: 0, w: 1920, h: 2110 });
        expect(freeAreaBesideApp()).toEqual({ left: 1920, top: 0, width: 1920, height: 2110 });
        layout({ x: 1400, y: 0, w: 2440, h: 2110 });
        expect(freeAreaBesideApp()).toEqual({ left: 0, top: 0, width: 1400, height: 2110 });
        layout({ x: 0, y: 0, w: 3840, h: 1300 });
        expect(freeAreaBesideApp()).toEqual({ left: 0, top: 1300, width: 3840, height: 810 });
    });

    it('is none when the app fills its screen, or leaves too little', () => {
        layout({ x: 0, y: 0, w: 3840, h: 2110 });
        expect(freeAreaBesideApp()).toBeNull();
        layout({ x: 0, y: 0, w: 3400, h: 2110 }); // 440 px left: too narrow
        expect(freeAreaBesideApp()).toBeNull();
    });
});

describe('screenOf', () => {
    it('is the screen without the system\'s bars', () => {
        layout({ x: 200, y: 100, w: 1200, h: 800 });
        expect(screenOf(window)).toEqual({ x: 0, y: 0, width: 3840, height: 2110 });
    });
});

describe('appMachine', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('says the browser, its language, how wide it writes and whether it animates', () => {
        const asked = vi.fn((query: string) => ({ matches: query.includes('reduced-motion') }));
        vi.stubGlobal('matchMedia', asked);
        expect(appMachine()).toEqual({
            browser: navigator.userAgent, language: navigator.language, letters: measureLetters(), reduced_motion: true,
        });
        expect(asked).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    });
});

describe('scrollBarsOf', () => {
    afterEach(() => vi.restoreAllMocks());

    it('is the room an area leaves its bar, measured again as the browser zooms', () => {
        const frame = document.body.appendChild(document.createElement('iframe'));
        const win = frame.contentWindow!;
        const areas = () => win.document.body.children.length;
        let bar = 15;
        const measured = vi.spyOn(win.HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => 50);
        vi.spyOn(win.Element.prototype, 'clientWidth', 'get').mockImplementation(() => 50 - bar);
        expect([scrollBarsOf(win), scrollBarsOf(win)]).toEqual([15, 15]);
        expect(measured).toHaveBeenCalledTimes(1);
        bar = 12;
        Object.defineProperty(win, 'devicePixelRatio', { value: 1.25, configurable: true });
        expect(scrollBarsOf(win)).toBe(12);
        expect(areas()).toBe(0);
        frame.remove();
    });
});

describe('measureLetters', () => {
    it('writes a line in the app\'s font, out of sight, and leaves nothing behind', () => {
        const measured: string[] = [];
        const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
            measured.push(`${this.parentElement?.tagName} ${this.style.visibility} ${this.style.fontFamily}`);
            return { width: 1403.6 } as DOMRect;
        });
        expect([measureLetters(), measureLetters()]).toEqual([1404, 1404]);
        // Once: a page keeps its font.
        expect(measured).toEqual(['BODY hidden ']);
        expect(document.body.querySelector('span')).toBeNull();
        rect.mockRestore();
    });
});

describe('screens', () => {
    afterEach(() => {
        setExtended(undefined);
        Reflect.deleteProperty(window, 'getScreenDetails');
    });

    it('tells a second screen apart from screen.isExtended alone', () => {
        expect(hasOtherScreen()).toBe(false);
        setExtended(true);
        expect(hasOtherScreen()).toBe(true);
    });

    it('reads the screen the app is not on, and remembers it', async () => {
        setExtended(true);
        Object.assign(window, { getScreenDetails: vi.fn(async () => ({ screens: [main, side], currentScreen: main })) });
        expect(await readOtherScreen()).toEqual({ left: -1280, top: 100, width: 1280, height: 984 });
        expect(knownOtherScreen()).toEqual({ left: -1280, top: 100, width: 1280, height: 984 });
    });

    it('has none without a second screen, the API, or the permission', async () => {
        expect(await readOtherScreen()).toBeNull();
        setExtended(true);
        expect(await readOtherScreen()).toBeNull(); // no getScreenDetails
        Object.assign(window, { getScreenDetails: vi.fn(async () => { throw new Error('denied'); }) });
        expect(await readOtherScreen()).toBeNull();
    });

    it('reads it ahead only when the browser already allows it', async () => {
        setExtended(true);
        const getScreenDetails = vi.fn(async () => ({ screens: [main, side], currentScreen: main }));
        Object.assign(window, { getScreenDetails });
        const query = vi.fn(async () => ({ state: 'prompt' }));
        Object.defineProperty(navigator, 'permissions', { value: { query }, configurable: true });
        await primeOtherScreen();
        expect(getScreenDetails).not.toHaveBeenCalled();
        query.mockResolvedValueOnce({ state: 'granted' });
        await primeOtherScreen();
        expect(getScreenDetails).toHaveBeenCalled();
    });

    it('places a popup over a screen area, else leaves it to the browser', () => {
        expect(popupFeatures({ left: -1280, top: 100, width: 1280, height: 984 }, { width: 1400, height: 760 }))
            .toBe('popup=yes,resizable=yes,scrollbars=yes,left=-1280,top=100,width=1280,height=984');
        expect(popupFeatures(null, { width: 1400, height: 760 })).toBe('popup=yes,resizable=yes,scrollbars=yes,width=1400,height=760');
    });
});

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InteractionLogEntry } from '../types';
import { interactionLogger } from './interactionLogger';
import { wayTo } from './pointerWay';
import { nameOf, openWindows, OVERFLOW_VIEWER, recordFramePlace, recordOn, relayViewerGesture, watchWindow } from './screenLog';

/** The log without what changes from one run to the next — times, ids, the gestures' ranks — and without how they went on. */
const GOES_ON = ['n', 'pressed', 'held', 'way', 'along', 'typed'];
const log = () => interactionLogger.getLog().map(({ type, details, gesture }: InteractionLogEntry) => {
    if (!gesture) return { type, details };
    return { type, details, gesture: Object.fromEntries(Object.entries(gesture).filter(([field]) => !GOES_ON.includes(field))) };
});
const types = () => interactionLogger.getLog().map(e => e.type);
const el = (name: string) => document.querySelector<HTMLElement>(`[data-testid="${name}"], #${name}`)!;

const mouse = (type: string, target: Element, init: WheelEventInit = {}) =>
    target.dispatchEvent(new (type === 'wheel' ? WheelEvent : MouseEvent)(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 20, ...init }));

/** A press and its release, as a browser sends them: the click comes with the release. */
const press = (target: Element, { to = [10, 20], detail = 1, button = 0 } = {}) => {
    mouse('pointerdown', target, { button });
    mouse('mousedown', target, { button, detail });
    mouse('pointerup', target, { button, clientX: to[0], clientY: to[1] });
    mouse('mouseup', target, { button, clientX: to[0], clientY: to[1] });
    mouse('click', target, { button, detail, clientX: to[0], clientY: to[1] });
};
const key = (target: Element, pressed: string, init: KeyboardEventInit = {}) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: pressed, bubbles: true, ...init }));
const type = (target: Element, value: string) => {
    (target as HTMLInputElement).value = value;
    target.dispatchEvent(new Event('input', { bubbles: true }));
};
const settle = () => vi.advanceTimersByTime(1000);

describe('screenLog', () => {
    let stop: () => void;

    beforeEach(() => {
        vi.useFakeTimers();
        document.body.innerHTML = `
            <div data-testid="panel">
                <button data-testid="save" title="Keep the session">Save <b id="bold">now</b></button>
                <button data-testid="quiet">Unfold</button>
                <input data-testid="search" type="text">
                <input data-testid="box" type="checkbox">
                <select data-testid="pick"><option>a</option><option>b</option></select>
                <svg><g id="line-1"><path class="wire"></path></g></svg>
                <div data-testid="feed"><p id="row"></p></div>
            </div>
            <div data-hover-card style="display: none">A hidden card</div>`;
        interactionLogger.clear();
        wayTo('main');
        stop = watchWindow(window);
        el('save').addEventListener('click', () => interactionLogger.record('session_saved', { output_folder: '/x' }));
        el('search').addEventListener('input', () => {
            if ((el('search') as HTMLInputElement).value.startsWith('!')) interactionLogger.record('inspect_query_changed', { query: '!' });
        });
        document.addEventListener('keydown', onEscape);
    });
    const onEscape = (e: KeyboardEvent) => {
        if (e.key === 'Escape') interactionLogger.record('overflow_loop_cleared', { reason: 'escape' });
    };
    afterEach(() => {
        stop();
        document.removeEventListener('keydown', onEscape);
        vi.useRealTimers();
    });

    it('names an element by its test id, else an HTML id: an SVG id is the drawing\'s', () => {
        expect(nameOf(el('bold'))).toBe('bold');
        expect(nameOf(document.querySelector('.wire'))).toBe('panel');
        expect(nameOf(document.body)).toBe('');
        expect(nameOf(null)).toBe('');
    });

    describe('presses', () => {
        it('says of an event which click it came from, once', () => {
            press(el('save'));
            settle();
            expect(log()).toEqual([
                { type: 'session_saved', details: { output_folder: '/x' }, gesture: { kind: 'click', on: 'save', at: [10, 20] } },
            ]);
        });

        it('logs a click no event tells of', () => {
            press(el('quiet'));
            settle();
            expect(log()).toEqual([{
                type: 'control_clicked', details: { control: 'quiet', label: 'Unfold' },
                gesture: { kind: 'click', on: 'quiet', at: [10, 20] },
            }]);
        });

        it('a press the browser keeps for itself ends there: what the pointer does next is not its doing', () => {
            mouse('pointerdown', el('quiet'));
            mouse('pointercancel', el('quiet'));
            mouse('pointermove', el('search'), { clientX: 90 });
            settle();
            expect(log()).toEqual([
                { type: 'pointer_rested', details: { control: 'search', tooltip: '' }, gesture: { kind: 'hover', on: 'search', at: [90, 20] } },
            ]);
        });

        it('says when the button went down and for how long it stayed so, whatever becomes of the click', () => {
            const start = Date.now();
            mouse('pointerdown', el('quiet'));
            vi.advanceTimersByTime(80);
            // An answer has taken the button away: the browser makes no click of it.
            el('quiet').remove();
            mouse('pointerup', el('panel'));
            settle();
            const [{ type, details, gesture }] = interactionLogger.getLog();
            expect({ type, details }).toEqual({ type: 'control_clicked', details: { control: 'quiet', label: 'Unfold' } });
            expect(gesture).toMatchObject({ at: [10, 20], pressed: new Date(start).toISOString(), held: 80 });
        });

        it('gives a second click its rank: a double-click is told from two', () => {
            press(el('quiet'));
            settle();
            press(el('quiet'), { detail: 2 });
            settle();
            const counts = interactionLogger.getLog().map(e => e.gesture?.count);
            expect(counts).toEqual([undefined, 2]);
        });

        it('logs a drag no event tells of: it takes the focus, pans, selects', () => {
            press(el('panel'), { to: [80, 20] });
            settle();
            expect(log()).toEqual([{
                type: 'pointer_dragged', details: { control: 'panel' }, gesture: { kind: 'drag', on: 'panel', at: [10, 20], to: [80, 20] },
            }]);
        });

        it('a click that moved a little says where it ended: what it moved comes from it', () => {
            mouse('wheel', el('feed'));
            mouse('pointerdown', el('panel'));
            mouse('pointermove', el('panel'), { clientX: 13, clientY: 24 });
            recordOn(el('panel'), () => interactionLogger.recordSettled('sld_view_settled', { scale: 1, tx: 3, ty: 4 }));
            mouse('pointerup', el('panel'), { clientX: 14, clientY: 24 });
            settle();
            const gesture = { kind: 'click', on: 'panel', at: [10, 20], to: [14, 24] };
            expect(log()).toEqual([
                { type: 'sld_view_settled', details: { scale: 1, tx: 3, ty: 4 }, gesture },
            ]);
        });

        it('a click that moved and came back ended where it was', () => {
            mouse('pointerdown', el('quiet'));
            mouse('pointermove', el('quiet'), { clientX: 12, clientY: 20 });
            mouse('pointerup', el('quiet'));
            settle();
            expect(log()[0].gesture).toEqual({ kind: 'click', on: 'quiet', at: [10, 20] });
        });

        it('leaves the other buttons', () => {
            press(el('quiet'), { button: 2 });
            settle();
            expect(types()).not.toContain('control_clicked');
        });

        it('keeps the fraction of a px a dense screen has', () => {
            mouse('pointerdown', el('quiet'), { clientX: 10.5, clientY: 20.333 });
            mouse('pointerup', el('quiet'), { clientX: 10.5, clientY: 20.333 });
            settle();
            expect(interactionLogger.getLog()[0].gesture?.at).toEqual([10.5, 20.33]);
        });

        it('a drag an event tells of says from where to where', () => {
            const onUp = () => interactionLogger.record('diagram_view_settled', { tab: 'n' });
            el('panel').addEventListener('mouseup', onUp);
            press(el('panel'), { to: [80, 20] });
            settle();
            expect(log()[0].gesture).toEqual({ kind: 'drag', on: 'panel', at: [10, 20], to: [80, 20] });
        });
    });

    describe('keys and inputs', () => {
        it('logs the keys that act: not those typed in a field', () => {
            key(el('search'), 'a');
            key(el('search'), 'ArrowLeft');
            key(document.body, 's', { ctrlKey: true });
            settle();
            expect(types()).toEqual([]);
            key(el('search'), 'Enter');
            settle();
            key(el('pick'), 'ArrowDown');
            settle();
            key(document.body, 'Escape');
            settle();
            expect(log()).toEqual([
                { type: 'key_pressed', details: { key: 'Enter', control: 'search' }, gesture: { kind: 'key', on: 'search', key: 'Enter' } },
                { type: 'key_pressed', details: { key: 'ArrowDown', control: 'pick' }, gesture: { kind: 'key', on: 'pick', key: 'ArrowDown' } },
                { type: 'overflow_loop_cleared', details: { reason: 'escape' }, gesture: { kind: 'key', on: '', key: 'Escape' } },
            ]);
        });

        it('says when Shift goes with it: back to the control before', () => {
            key(el('search'), 'Tab', { shiftKey: true });
            settle();
            expect(log()).toEqual([
                { type: 'key_pressed', details: { key: 'Shift+Tab', control: 'search' }, gesture: { kind: 'key', on: 'search', key: 'Shift+Tab' } },
            ]);
        });

        it('a picker\'s Backspace acts once nothing is typed: it takes an element picked away', () => {
            const picker = el('search') as HTMLInputElement;
            key(picker, 'Backspace'); // an empty field, not a picker
            picker.setAttribute('role', 'combobox');
            picker.value = 'ab';
            key(picker, 'Backspace');
            settle();
            expect(types()).toEqual([]);
            picker.value = '';
            key(picker, 'Backspace');
            settle();
            expect(log()).toEqual([
                { type: 'key_pressed', details: { key: 'Backspace', control: 'search' }, gesture: { kind: 'key', on: 'search', key: 'Backspace' } },
            ]);
        });

        it('logs what a field reads once the typing rests, unless an event says it', () => {
            for (const text of ['a', 'ab', 'abc']) {
                type(el('search'), text);
                vi.advanceTimersByTime(100);
            }
            settle();
            type(el('search'), '!');
            settle();
            type(el('box'), 'on'); // the click says it all
            settle();
            expect(log()).toEqual([
                { type: 'input_changed', details: { control: 'search', value: 'abc' }, gesture: { kind: 'input', on: 'search', value: 'abc' } },
                { type: 'inspect_query_changed', details: { query: '!' }, gesture: { kind: 'input', on: 'search', value: '!' } },
            ]);
        });

        it('says letter after letter what the field read before', () => {
            for (const text of ['a', 'ab', 'abc']) {
                type(el('search'), text);
                vi.advanceTimersByTime(100);
            }
            settle();
            type(el('search'), 'abcd');
            settle();
            expect(interactionLogger.getLog().map(e => e.gesture?.typed)).toEqual([[[200, 'a'], [100, 'ab']], undefined]);
        });

        it('a key that types is the input\'s', () => {
            key(el('pick'), 'ArrowDown');
            type(el('pick'), 'b');
            settle();
            expect(types()).toEqual(['input_changed']);
        });

        it('what was typed comes before the click that follows it, on a busy page too', () => {
            type(el('search'), 'abc');
            press(el('save'));
            expect(types()).toEqual(['input_changed', 'session_saved']);
        });
    });

    describe('scrolls', () => {
        const scrollTo = (top: number) => {
            el('feed').scrollTop = top;
            el('feed').dispatchEvent(new Event('scroll'));
        };

        it('logs where the operator left an area, not where the app brought it', () => {
            scrollTo(40); // a card brought in sight
            settle();
            expect(types()).toEqual([]);
            for (const top of [50, 90, 120]) {
                mouse('wheel', el('row'), { clientX: top });
                scrollTo(top);
            }
            settle();
            expect(log()).toEqual([{
                type: 'scroll_settled', details: { area: 'feed', top: 120, left: 0 }, gesture: { kind: 'scroll', on: 'row', at: [120, 20] },
            }]);
        });

        it('one made with the scroll bar, or by a key, says so', () => {
            mouse('pointerdown', el('feed'));
            mouse('pointermove', el('feed'), { clientY: 60 });
            scrollTo(70);
            mouse('pointerup', el('feed'), { clientY: 60 });
            settle();
            key(el('feed'), 'End');
            vi.advanceTimersByTime(16); // the browser scrolls at its next frame
            scrollTo(300);
            settle();
            expect(log()).toEqual([
                { type: 'scroll_settled', details: { area: 'feed', top: 70, left: 0 }, gesture: { kind: 'drag', on: 'feed', at: [10, 20], to: [10, 60] } },
                { type: 'key_pressed', details: { key: 'End', control: 'feed' }, gesture: { kind: 'key', on: 'feed', key: 'End' } },
                { type: 'scroll_settled', details: { area: 'feed', top: 300, left: 0 }, gesture: { kind: 'scroll', on: 'feed' } },
            ]);
        });

        it('logs one area after the other, not what the first one moves along', () => {
            const turn = (area: HTMLElement, top: number, along?: HTMLElement) => {
                mouse('wheel', area);
                for (const moved of along ? [area, along] : [area]) {
                    moved.scrollTop = top;
                    moved.dispatchEvent(new Event('scroll'));
                }
            };
            turn(el('feed'), 30);
            settle();
            turn(el('panel'), 70, el('feed'));
            settle();
            expect(log().map(e => e.details)).toEqual([{ area: 'feed', top: 30, left: 0 }, { area: 'panel', top: 70, left: 0 }]);
        });
    });

    describe('hover', () => {
        const move = (target: Element) => mouse('pointermove', target);

        it('logs what the pointer rests on, and the text read there, once', () => {
            move(el('save'));
            vi.advanceTimersByTime(300);
            expect(types()).toEqual([]);
            settle();
            for (const target of [el('quiet'), el('quiet'), el('row')]) {
                move(target);
                settle();
            }
            move(el('save')); // on its way
            move(el('row'));
            settle();
            expect(log()).toEqual([
                { type: 'pointer_rested', details: { control: 'save', tooltip: 'Keep the session' }, gesture: { kind: 'hover', on: 'save', at: [10, 20] } },
                { type: 'pointer_rested', details: { control: 'quiet', tooltip: '' }, gesture: { kind: 'hover', on: 'quiet', at: [10, 20] } },
                { type: 'pointer_rested', details: { control: 'row', tooltip: '' }, gesture: { kind: 'hover', on: 'row', at: [10, 20] } },
            ]);
        });

        it('reads the card the app shows rather than the title', () => {
            const card = document.querySelector<HTMLElement>('[data-hover-card]')!;
            card.textContent = 'LINE_A   98 %';
            card.style.display = 'block';
            move(el('save'));
            settle();
            expect(interactionLogger.getLog()[0].details.tooltip).toBe('LINE_A 98 %');
        });

        it('after a click, the title is put away: only a card counts', () => {
            press(el('quiet'));
            press(el('save'));
            settle();
            expect(types()).not.toContain('pointer_rested');
            move(el('save'));
            settle();
            expect(types()).toContain('pointer_rested');
        });

        it('a press says where the pointer is: only what it goes to next is news', () => {
            press(el('quiet'));
            settle();
            move(el('quiet'));
            settle();
            expect(types()).toEqual(['control_clicked']);
            move(el('row'));
            settle();
            expect(types()).toEqual(['control_clicked', 'pointer_rested']);
        });

        it('once the wheel has turned, what is under the pointer is unknown until it moves', () => {
            move(el('row'));
            settle();
            mouse('wheel', el('row'));
            settle();
            expect(types()).toEqual(['pointer_rested']);
            move(el('row'));
            settle();
            expect(types()).toEqual(['pointer_rested', 'pointer_rested']);
        });

        it('gone into the frame of the hierarchical graph, whose page tells the rest, it rests on nothing here', () => {
            document.body.insertAdjacentHTML('beforeend', '<iframe id="graph"></iframe>');
            press(el('save'));
            mouse('pointerover', el('graph'));
            relayViewerGesture({ type: 'cs4g:gesture', gesture: { kind: 'click', on: 'node1', at: [5, 6] }, label: '' });
            relayViewerGesture({ type: 'cs4g:gesture-done' });
            settle();
            expect(types()).toEqual(['session_saved', 'control_clicked']);
            move(el('save'));
            settle();
            expect(types()).toEqual(['session_saved', 'control_clicked', 'pointer_rested']);
        });

        it('a rest the page was too busy to see is logged as the pointer goes on, with what it read', () => {
            const card = document.querySelector<HTMLElement>('[data-hover-card]')!;
            card.style.display = '';
            el('save').addEventListener('pointerout', () => { card.style.display = 'none'; });
            move(el('save'));
            // Its timers late: the clock goes on, none of them has run.
            const later = performance.now() + 700;
            const now = vi.spyOn(performance, 'now').mockReturnValue(later);
            mouse('pointerout', el('save'));
            move(el('quiet'));
            press(el('quiet'));
            now.mockRestore();
            settle();
            expect(log().map(e => [e.type, e.gesture?.on, e.details.tooltip])).toEqual([
                ['pointer_rested', 'save', 'A hidden card'], ['control_clicked', 'quiet', undefined],
            ]);
        });

        it('a rest already looked at is not read again as the pointer goes on', () => {
            const card = document.querySelector<HTMLElement>('[data-hover-card]')!;
            card.style.display = '';
            move(el('row'));
            settle();
            card.style.display = 'none';
            mouse('pointerout', el('row'));
            press(el('quiet'));
            settle();
            expect(types()).toEqual(['pointer_rested', 'control_clicked']);
        });

        it('the way of the pointer goes with the next gesture made with it, a key has none', () => {
            const start = new Date().toISOString();
            move(el('save'));
            vi.advanceTimersByTime(40);
            mouse('pointermove', el('bold'), { clientX: 30 }); // in the same button
            vi.advanceTimersByTime(20);
            mouse('pointermove', el('quiet'), { clientX: 60 });
            key(el('search'), 'Enter');
            press(el('quiet'));
            settle();
            expect(interactionLogger.getLog().map(e => [e.type, e.gesture?.way])).toEqual([
                ['key_pressed', undefined],
                ['control_clicked', `${start} 10,20 +60 60,20`],
            ]);
        });

        it('a drag is no part of it: it says itself where it went, and when since its press', () => {
            mouse('pointerdown', el('row'));
            for (const clientX of [30, 50, 70, 90]) {
                vi.advanceTimersByTime(60);
                mouse('pointermove', el('row'), { clientX });
            }
            vi.advanceTimersByTime(80);
            mouse('pointerup', el('row'), { clientX: 90 });
            vi.advanceTimersByTime(50);
            mouse('pointermove', el('row'), { clientX: 95 });
            settle();
            expect(interactionLogger.getLog().map(({ type, gesture }) => [type, gesture?.way, gesture?.held, gesture?.along])).toEqual([
                ['pointer_dragged', undefined, 320, '+60 30,20 +120 70,20 +60 90,20'],
            ]);
            expect(wayTo('main').way).toMatch(/ 95,20$/);
        });

        it('a click that slipped says where it ended, not how', () => {
            mouse('pointerdown', el('quiet'));
            mouse('pointermove', el('quiet'), { clientX: 12 });
            mouse('pointerup', el('quiet'), { clientX: 13 });
            settle();
            expect(interactionLogger.getLog()[0].gesture).toMatchObject({ kind: 'click', to: [13, 20] });
            expect(interactionLogger.getLog()[0].gesture).not.toHaveProperty('along');
        });

        it('the turns of the wheel are on the way: to its gesture the first one, to the next the others', () => {
            const start = Date.now();
            move(el('row'));
            for (let turn = 1; turn <= 5; turn++) {
                vi.advanceTimersByTime(60);
                mouse('wheel', el('row'), { deltaY: -100 - turn });
            }
            recordOn(el('panel'), () => interactionLogger.record('diagram_view_settled', { tab: 'n' }));
            press(el('quiet'));
            settle();
            expect(interactionLogger.getLog().map(e => e.gesture?.way)).toEqual([
                `${new Date(start).toISOString()} 10,20 +60 10,20~-101`,
                `${new Date(start + 120).toISOString()} 10,20~-102 +120 10,20~-103,-104 +60 10,20~-105`,
            ]);
        });

        it('the wheel turned where nothing moves leaves its way to the next gesture', () => {
            const start = Date.now();
            move(el('row'));
            vi.advanceTimersByTime(500);
            mouse('wheel', el('row'), { deltaY: 40 });
            vi.advanceTimersByTime(500);
            mouse('pointermove', el('quiet'), { clientX: 30 });
            press(el('quiet'), { clientX: 30 });
            settle();
            expect(interactionLogger.getLog().map(e => [e.type, e.gesture?.way])).toEqual([
                ['control_clicked', `${new Date(start).toISOString()} 10,20 +500 10,20~40 +500 30,20`],
            ]);
        });

        it('a wheel that counts in lines or in pages is told in px', () => {
            mouse('wheel', el('row'), { deltaY: 1 }); // the first is its gesture's
            mouse('wheel', el('row'), { deltaY: 3, deltaX: 1, deltaMode: 1 });
            mouse('wheel', el('row'), { deltaY: -1, deltaMode: 2 });
            expect(wayTo('main').way).toContain(` 10,20~99/33 +0 10,20~-${window.innerHeight}`);
        });

        it('ends with the pointer out of the window, not off an element', () => {
            move(el('save'));
            settle();
            mouse('pointerleave', el('save'), { bubbles: false });
            expect(log()).toHaveLength(1);
            mouse('pointerleave', document.documentElement, { bubbles: false });
            expect(log()[1]).toEqual({ type: 'pointer_rested', details: { control: '', tooltip: '' }, gesture: { kind: 'hover', on: '' } });
        });
    });

    describe('windows', () => {
        const size = (width: number) => {
            Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
            window.dispatchEvent(new Event('resize'));
        };
        const width = window.innerWidth;
        afterEach(() => size(width));

        it('lists the windows on screen and logs the size one is given', () => {
            const { innerHeight: height, outerWidth, outerHeight, screen } = window;
            const place = {
                window: 'main', x: 0, y: 0, height, frame_height: outerHeight - height, pixel_ratio: 1, scroll_bars: 0,
                screen: { x: 0, y: 0, width: screen.availWidth, height: screen.availHeight },
            };
            expect(openWindows()).toEqual([{ ...place, width, frame_width: outerWidth - width }]);
            size(700);
            size(640);
            settle();
            expect(log()).toEqual([{ type: 'window_placed', details: { ...place, width: 640, frame_width: outerWidth - 640 } }]);
        });

        it('moved, it says so once the pointer is back in it', () => {
            Object.defineProperty(window, 'screenX', { value: 300, configurable: true });
            document.documentElement.dispatchEvent(new MouseEvent('pointerenter'));
            settle();
            Object.defineProperty(window, 'screenX', { value: 0, configurable: true });
            expect(log()).toEqual([{ type: 'window_placed', details: { ...openWindows()[0], x: 300 } }]);
        });

        it('taken to a screen of another density, then to a third one, it says so each time', () => {
            stop();
            const asked: string[] = [];
            let taken = () => {};
            vi.stubGlobal('matchMedia', (query: string) => {
                asked.push(query);
                return { addEventListener: (_: string, changed: () => void) => { taken = changed; } };
            });
            const density = (ratio: number) => {
                Object.defineProperty(window, 'devicePixelRatio', { value: ratio, configurable: true });
                taken();
                settle();
            };
            stop = watchWindow(window);
            density(2);
            density(1.25);
            stop();
            density(1);
            vi.unstubAllGlobals();
            expect(asked).toEqual(['(resolution: 1dppx)', '(resolution: 2dppx)', '(resolution: 1.25dppx)']);
            expect(log().map(e => [e.type, e.details.pixel_ratio])).toEqual([['window_placed', 2], ['window_placed', 1.25]]);
        });

        it('tells the gestures of a window the app opened, and its end', () => {
            const popup = document.createElement('iframe');
            document.body.appendChild(popup);
            const win = popup.contentWindow!;
            win.document.body.innerHTML = '<button data-testid="there">Go</button>';
            watchWindow(win, 'table');
            expect(openWindows().map(w => w.window)).toEqual(['main', 'table']);
            settle();
            // The place it opened at.
            expect(log()).toEqual([{ type: 'window_placed', details: openWindows()[1] }]);
            const there = win.document.querySelector('button')!;
            mouse('pointerdown', there);
            mouse('pointerup', there);
            // The popup's own timers.
            vi.advanceTimersByTime(1000);
            win.dispatchEvent(new Event('pagehide'));
            expect(openWindows().map(w => w.window)).toEqual(['main']);
            expect(types()).toContain('window_closed');
        });

        it('a floating window is logged where it was left, once', () => {
            const frame = el('feed');
            for (const left of [10, 60]) {
                frame.getBoundingClientRect = () => ({ left, top: 5, width: 300.4, height: 200, x: left, y: 5, right: 0, bottom: 0, toJSON: () => ({}) });
                recordFramePlace(frame);
            }
            settle();
            expect(log()).toEqual([{
                type: 'floating_window_placed', details: { frame: 'feed', x: 60, y: 5, width: 300, height: 200 },
                gesture: { kind: 'drag', on: 'feed' },
            }]);
        });

        it('dragged, it comes from that drag', () => {
            const frame = el('feed');
            mouse('pointerdown', el('row'));
            for (const clientX of [12, 40, 90]) {
                mouse('pointermove', el('row'), { clientX });
                if (clientX > 20) recordFramePlace(frame);
            }
            mouse('pointerup', el('row'), { clientX: 90 });
            settle();
            expect(log().map(e => [e.type, e.gesture])).toEqual([
                ['floating_window_placed', { kind: 'drag', on: 'row', at: [10, 20], to: [90, 20] }],
            ]);
        });

        it('a view the wheel leaves, once it settles, comes from that wheel', () => {
            mouse('wheel', el('row'), { clientX: 33 });
            settle();
            recordOn(el('panel'), () => interactionLogger.record('diagram_view_settled', { tab: 'n' }));
            expect(log()[0].gesture).toEqual({ kind: 'scroll', on: 'row', at: [33, 20] });
        });

        it('recordOn keeps the gesture under way', () => {
            const made = { n: 99, kind: 'click' as const, on: 'save' };
            interactionLogger.setGesture(made);
            recordOn(el('feed'), () => interactionLogger.record('zoom_in', { tab: 'n' }));
            expect(interactionLogger.getLog()[0].gesture).toBe(made);
            expect(interactionLogger.gestureUnderWay).toBe(made);
            interactionLogger.setGesture(null);
        });
    });

    describe('the overflow viewer, a document of its own', () => {
        const said = { window: OVERFLOW_VIEWER };

        it('what the viewer posts between a gesture and its end comes from it', () => {
            relayViewerGesture({ type: 'cs4g:gesture', gesture: { kind: 'click', on: 'layer-coral', at: [5, 6] }, label: 'Positive (4)' });
            interactionLogger.record('overflow_layer_toggled', { key: 'coral', label: 'Positive', visible: false });
            relayViewerGesture({ type: 'cs4g:gesture-done' });
            expect(log()).toEqual([{
                type: 'overflow_layer_toggled', details: { key: 'coral', label: 'Positive', visible: false },
                gesture: { ...said, kind: 'click', on: 'layer-coral', at: [5, 6] },
            }]);
            expect(interactionLogger.gestureUnderWay).toBeNull();
        });

        it('a gesture it posts nothing for is logged as any other', () => {
            relayViewerGesture({ type: 'cs4g:gesture', gesture: { kind: 'click', on: 'node1', at: [5, 6] }, label: 'Saucats 400kV' });
            relayViewerGesture({ type: 'cs4g:gesture-done' });
            relayViewerGesture({ type: 'cs4g:gesture', gesture: { kind: 'key', on: '', key: 'Escape' } });
            relayViewerGesture({ type: 'cs4g:gesture-done' });
            for (const value of ['S', 'Sa']) {
                relayViewerGesture({ type: 'cs4g:gesture', gesture: { kind: 'input', on: 'search', value } });
                relayViewerGesture({ type: 'cs4g:gesture-done' });
            }
            relayViewerGesture({ type: 'cs4g:gesture', gesture: { kind: 'hover', on: 'edge3', at: [1, 2] }, tooltip: 'A → B' });
            relayViewerGesture({ type: 'cs4g:gesture-done' });
            expect(log().map(e => [e.type, e.details])).toEqual([
                ['control_clicked', { control: 'node1', label: 'Saucats 400kV' }],
                ['key_pressed', { key: 'Escape', control: '' }],
                ['input_changed', { control: 'search', value: 'Sa' }],
                ['pointer_rested', { control: 'edge3', tooltip: 'A → B' }],
            ]);
            expect(interactionLogger.getLog().every(e => e.gesture?.window === OVERFLOW_VIEWER)).toBe(true);
        });

        it('its view and its sidebar are logged where the wheel or the drag left them', () => {
            const drag = { rank: 1, kind: 'drag' as const, on: 'graph0', at: [5, 6] as [number, number] };
            relayViewerGesture({ type: 'cs4g:view-changed', x: 0, y: 0, w: 10, h: 10, mover: { ...drag, to: [9, 6] } });
            relayViewerGesture({ type: 'cs4g:view-changed', x: 1, y: 2, w: 5, h: 5, mover: { ...drag, to: [20, 6] } });
            settle();
            relayViewerGesture({ type: 'cs4g:scrolled', area: 'sidebar', top: 10, left: 0, mover: { rank: 2, kind: 'scroll', on: 'info', at: [1, 2] } });
            settle();
            relayViewerGesture({ type: 'cs4g:scrolled', area: 'sidebar', top: 30, left: 0 }); // by a key
            settle();
            expect(log()).toEqual([
                { type: 'overflow_graph_view_settled', details: { x: 1, y: 2, w: 5, h: 5 }, gesture: { ...said, kind: 'drag', on: 'graph0', at: [5, 6], to: [20, 6] } },
                { type: 'scroll_settled', details: { area: 'sidebar', top: 10, left: 0 }, gesture: { ...said, kind: 'scroll', on: 'info', at: [1, 2] } },
                { type: 'scroll_settled', details: { area: 'sidebar', top: 30, left: 0 }, gesture: { ...said, kind: 'scroll', on: 'sidebar' } },
            ]);
            expect(new Set(interactionLogger.getLog().map(e => e.gesture?.n)).size).toBe(3);
        });

        it('a drag of it ends with how long it lasted and where it went', () => {
            const since = Date.now();
            const pressed = new Date(since).toISOString();
            const drag = { rank: 7, kind: 'drag' as const, on: 'graph0', at: [5, 6] as [number, number], pressed };
            const goes = (after: number, x: number, dragging = 7) => relayViewerGesture({ type: 'cs4g:pointer', time: since + after, at: [x, 6], dragging });
            goes(0, 9, 6); // one the browser kept for itself
            [20, 40, 120].forEach(after => goes(after, 5 + after));
            relayViewerGesture({ type: 'cs4g:view-changed', x: 1, y: 2, w: 5, h: 5, mover: { ...drag, to: [125, 6] } });
            goes(180, 125);
            relayViewerGesture({ type: 'cs4g:dragged', mover: { ...drag, to: [125, 6], held: 180 } });
            settle();
            expect(interactionLogger.getLog().map(e => e.gesture)).toEqual([{
                ...said, n: expect.any(Number), kind: 'drag', on: 'graph0', at: [5, 6], to: [125, 6],
                pressed, held: 180, along: '+20 25,6 +100 125,6 +60 125,6',
            }]);
            // One that moved nothing is not logged.
            relayViewerGesture({ type: 'cs4g:dragged', mover: { ...drag, rank: 8, held: 10 } });
            expect(interactionLogger.getLog()).toHaveLength(1);
            expect(wayTo('main')).toEqual({});
        });

        it('a view one of its buttons changes comes from that click', () => {
            relayViewerGesture({ type: 'cs4g:gesture', gesture: { kind: 'click', on: 'zoom-in', at: [5, 6] }, label: '+' });
            relayViewerGesture({ type: 'cs4g:view-changed', x: 1, y: 2, w: 5, h: 5 });
            relayViewerGesture({ type: 'cs4g:gesture-done' });
            settle();
            expect(log().map(e => [e.type, e.gesture?.on])).toEqual([['overflow_graph_view_settled', 'zoom-in']]);
        });

        it('the way into it, then in it, goes with the gesture made there', () => {
            const time = Date.now();
            mouse('pointermove', el('row'));
            relayViewerGesture({ type: 'cs4g:pointer', time: time + 30, at: [3, 4], turns: [-40, -7], aside: 2 });
            relayViewerGesture({ type: 'cs4g:gesture', gesture: { kind: 'click', on: 'node1', at: [5, 6] }, label: '' });
            relayViewerGesture({ type: 'cs4g:gesture-done' });
            expect(interactionLogger.getLog()[0].gesture?.way).toBe(`${new Date(time).toISOString()} main:10,20 +30 3,4~-40,-7/2`);
        });

        it('hears of a drag that goes over it, which is no way', () => {
            const over = (time: number) => relayViewerGesture({ type: 'cs4g:pointer', time, at: [3, 4], elsewhere: false });
            mouse('pointerdown', el('row'));
            over(Date.now());
            vi.advanceTimersByTime(50);
            mouse('pointerup', el('row'), { clientX: 90 });
            over(Date.now() - 1); // told late
            expect(wayTo('main')).toEqual({});
            over(Date.now() + 1);
            expect(wayTo('main').way).toMatch(/ overflow-viewer:3,4$/);
        });

        it('back from it, the pointer is logged where it rests, were it where it was before', () => {
            const move = () => mouse('pointermove', el('row'));
            move();
            settle();
            relayViewerGesture({ type: 'cs4g:gesture', gesture: { kind: 'hover', on: 'node1', at: [5, 6] }, tooltip: '' });
            relayViewerGesture({ type: 'cs4g:gesture-done' });
            move();
            settle();
            expect(log().map(e => e.details.control)).toEqual(['row', 'node1', 'row']);
        });

        it('an end that finds another gesture under way leaves it', () => {
            const made = { n: 99, kind: 'click' as const, on: 'save' };
            interactionLogger.setGesture(made);
            relayViewerGesture({ type: 'cs4g:gesture-done' });
            expect(interactionLogger.gestureUnderWay).toBe(made);
            interactionLogger.setGesture(null);
        });
    });
});

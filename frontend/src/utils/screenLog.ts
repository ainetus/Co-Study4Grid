// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type { FrameGestureMessage, FrameMover } from '../overflowMessages';
import type { ScreenGesture } from '../types';
import { interactionLogger } from './interactionLogger';
import { passThrough, PointerWay, wayTo } from './pointerWay';
import { screenOf, scrollBarsOf } from './screens';

/**
 * The gestures on screen, as the page gets them — what makes the interaction
 * log complete whatever the interface shows.
 *
 * Every entry recorded while the page reacts to a press, a key or an input
 * carries that gesture (`gesture`: where it was made and how), so a replay
 * redoes it without knowing what each event means. A gesture nothing was
 * recorded for is recorded here, under a generic event: a panel unfolded, a
 * draft typed, a hover text read are on screen as much as an action selected.
 * docs/features/interaction-logging.md § Gestures on screen.
 *
 * The listeners are passive and run before the app's own; a pointer move only
 * notes where the pointer is: its way to the next gesture, looked at once it
 * rests.
 */

/** The app's own window; a detached tab's or a table's goes by the name it opened under. */
const MAIN = 'main';
/** Travel (px) from which a press is a drag, as for the diagrams (`CLICK_SLOP_PX`). */
const DRAG_PX = 6;
/** How long the pointer stays before it counts as at rest, a hover text as read. */
const REST_MS = 600;
/** Scroll events this close to a wheel turn, or to each other, are the operator's. */
const SCROLL_GAP_MS = 300;
const LABEL_MAX = 80;
const TOOLTIP_MAX = 200;

const COMMIT_KEYS = ['Escape', 'Enter', 'Tab'];
const MOVE_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' '];
const DELETE_KEYS = ['Backspace', 'Delete'];
const CONTROLS = 'button, a, label, summary, input, select, textarea, [role="button"], [role="tab"], [role="option"]';
/** What may change as the pointer comes to it, or leaves it. */
const HOVERED = `${CONTROLS}, [data-testid], [title]`;
/** Inputs a click switches: the click says it all. */
const CLICKED_INPUTS = ['checkbox', 'radio', 'button', 'submit', 'reset', 'file'];

const asElement = (target: EventTarget | null): Element | null =>
    (target && (target as Node).nodeType === Node.ELEMENT_NODE ? target as Element : null);

const clip = (text: string | null | undefined, max: number): string => {
    const line = (text ?? '').replace(/\s+/g, ' ').trim();
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** The nearest element with a name — its `data-testid`, else an HTML element's `id` ('' for none). */
export function nameOf(target: EventTarget | null): string {
    for (let el = asElement(target); el; el = el.parentElement) {
        const name = el.getAttribute('data-testid') || (el.namespaceURI?.endsWith('xhtml') ? el.id : '');
        if (name) return name;
    }
    return '';
}

/** How the control under `target` reads; '' away from any. */
function labelOf(target: EventTarget | null): string {
    const control = asElement(target)?.closest(CONTROLS);
    return clip(control?.getAttribute('aria-label') || control?.textContent || control?.getAttribute('title'), LABEL_MAX);
}

/**
 * What hovering shows: a card of the app's (marked `data-hover-card`), else
 * the browser's own for a `title` — which a click there puts away.
 */
function hoverText(doc: Document, target: EventTarget | null, clicked: boolean): string {
    const card = [...doc.querySelectorAll<HTMLElement>('[data-hover-card]')].find(c => c.style.display !== 'none');
    const titled = clicked ? null : asElement(target)?.closest('[title]');
    return clip(card ? card.textContent : titled?.getAttribute('title'), TOOLTIP_MAX);
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** The field whose value is typed, slid or picked under `target`, if any. */
const valueField = (target: EventTarget | null): Field | null => {
    const el = asElement(target) as Field | null;
    return el && ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) && !CLICKED_INPUTS.includes(el.type) ? el : null;
};

/**
 * Where a window is on the desktop, on which screen, and the page its browser
 * lays out there: its size, what the browser's frame adds to it — more as the
 * browser zooms in —, the pixels in one of its px, the room of a scroll bar.
 */
const placeOf = (window: string, win: Window) => ({
    window, x: win.screenX, y: win.screenY, width: win.innerWidth, height: win.innerHeight,
    frame_width: win.outerWidth - win.innerWidth, frame_height: win.outerHeight - win.innerHeight,
    pixel_ratio: win.devicePixelRatio, scroll_bars: scrollBarsOf(win), screen: screenOf(win),
});

/** How much the wheel turned, in px: some browsers count in lines, or in pages. */
const turnOf = (e: WheelEvent, pageHeight: number) => {
    const px = [1, 33, pageHeight][e.deltaMode] ?? 1;
    return { turns: [e.deltaY * px], aside: e.deltaX * px };
};

/** Where the pointer is on a page: to the fraction of a px a dense screen has. */
const pointAt = (e: MouseEvent): [number, number] => [e.clientX, e.clientY].map(v => Math.round(v * 100) / 100) as [number, number];

const watched = new Map<Window, string>();
/** What last moved something in each window: the wheel, or the press that dragged. */
const movers = new Map<Window, ScreenGesture>();
/**
 * What the pointer was last logged on, and the hover text it read there —
 * there is one pointer for every window; null: anywhere, for all the log says.
 */
let pointed: { window: string; on: EventTarget | null; tooltip: string } | null = null;

/** Every window of the app, for the view a study's log opens with. */
export const openWindows = (): ReturnType<typeof placeOf>[] =>
    [...watched].filter(([win]) => !win.closed).map(([win, name]) => placeOf(name, win));

/** What the pointer is over, in the app's windows. */
let over: Element | null = null;
/** Until when the button is down in them: dragged over the viewer, its frame hears of the pointer too. */
let pressedUntil = 0;

let gestureCount = 0;
/** The last gesture that took the pointer's way along. */
let cameBy: ScreenGesture | null = null;

/** A gesture made in `window` — with the way the pointer took to it, when it is one of the pointer's. */
function newGesture(window: string, made: Omit<ScreenGesture, 'n' | 'window'>): ScreenGesture {
    const gesture: ScreenGesture = { n: ++gestureCount, ...(window === MAIN ? {} : { window }), ...made };
    if (made.at || made.kind === 'hover') {
        // The wheel turned where nothing moves: no entry carries its way.
        const untold = cameBy !== null && !interactionLogger.hasLogged(cameBy);
        if (untold) delete cameBy?.way;
        Object.assign(gesture, wayTo(window, untold));
        cameBy = gesture;
    }
    return gesture;
}

/**
 * Log where the operator left `frame`, a window floating in the page: moved
 * by its title bar, resized from its corner.
 */
export function recordFramePlace(frame: HTMLElement): void {
    const { left, top, width, height } = frame.getBoundingClientRect();
    recordOn(frame, () => interactionLogger.recordSettled('floating_window_placed', {
        frame: nameOf(frame), x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.round(height),
    }, `frame:${nameOf(frame)}`));
}

/**
 * Record what a drag or the wheel did to `target` — a place, a view — while
 * it goes on or once it rests: the entry comes from that gesture.
 */
export function recordOn(target: Element, record: () => void): void {
    const win = target.ownerDocument.defaultView;
    const under = interactionLogger.gestureUnderWay;
    if (!under) {
        const mover = win && movers.get(win);
        interactionLogger.setGesture(mover ?? newGesture((win && watched.get(win)) ?? MAIN, { kind: 'drag', on: nameOf(target) }));
    }
    record();
    if (!under) interactionLogger.setGesture(null);
}

/** How the hierarchical overflow viewer's frame goes by. */
export const OVERFLOW_VIEWER = 'overflow-viewer';

/** How the control under way in the viewer reads. */
let viewerLabel = '';
/** What last moved something in the viewer, and its rank there. */
let viewerMover: { rank: number; gesture: ScreenGesture } | null = null;
/** The drag under way there: its rank, where it went. */
let viewerDrag: { rank: number; way: PointerWay } | null = null;

/** Record what the wheel or a drag moved in the viewer, unless a gesture under way did. */
function recordMoved({ rank, ...made }: FrameMover, record: () => void): void {
    const under = interactionLogger.gestureUnderWay;
    if (!under) {
        if (viewerMover?.rank === rank) Object.assign(viewerMover.gesture, made);
        else viewerMover = { rank, gesture: newGesture(OVERFLOW_VIEWER, made) };
        interactionLogger.setGesture(viewerMover.gesture);
        pointed = null;
    }
    record();
    interactionLogger.setGesture(under);
}

/**
 * Log what the hierarchical overflow viewer says of the gestures made in it:
 * a document of its own, which only it can listen to.
 */
export function relayViewerGesture(msg: FrameGestureMessage): void {
    const { gestureUnderWay: gesture } = interactionLogger;
    switch (msg.type) {
        case 'cs4g:pointer':
            if (msg.time <= pressedUntil) return;
            if (msg.dragging === undefined) {
                passThrough({ time: msg.time, window: OVERFLOW_VIEWER, at: msg.at, turns: msg.turns, aside: msg.aside }, !!msg.elsewhere);
            } else {
                if (viewerDrag?.rank !== msg.dragging) viewerDrag = { rank: msg.dragging, way: new PointerWay() };
                viewerDrag.way.pass({ time: msg.time, window: OVERFLOW_VIEWER, at: msg.at });
            }
            break;
        case 'cs4g:gesture':
            interactionLogger.setGesture(newGesture(OVERFLOW_VIEWER, msg.gesture));
            pointed = null;
            viewerLabel = clip(msg.label, LABEL_MAX);
            if (msg.tooltip !== undefined) {
                interactionLogger.record('pointer_rested', { control: msg.gesture.on, tooltip: clip(msg.tooltip, TOOLTIP_MAX) });
            }
            break;
        case 'cs4g:gesture-done':
            if (gesture?.window !== OVERFLOW_VIEWER) return;
            if (!interactionLogger.hasLogged(gesture)) {
                const control = gesture.on;
                if (gesture.kind === 'click') interactionLogger.record('control_clicked', { control, label: viewerLabel });
                if (gesture.kind === 'key') interactionLogger.record('key_pressed', { key: gesture.key, control });
                if (gesture.kind === 'input') {
                    interactionLogger.recordSettled('input_changed', { control, value: gesture.value }, `input:${OVERFLOW_VIEWER}:${control}`);
                }
            }
            interactionLogger.setGesture(null);
            break;
        case 'cs4g:dragged': {
            const { rank, ...made } = msg.mover;
            if (viewerMover?.rank !== rank) return;
            Object.assign(viewerMover.gesture, made);
            if (viewerDrag?.rank === rank && made.pressed) viewerMover.gesture.along = viewerDrag.way.take(OVERFLOW_VIEWER, Date.parse(made.pressed));
            break;
        }
        case 'cs4g:view-changed': {
            const record = () => interactionLogger.recordSettled('overflow_graph_view_settled', { x: msg.x, y: msg.y, w: msg.w, h: msg.h });
            if (msg.mover) recordMoved(msg.mover, record);
            else record();
            break;
        }
        case 'cs4g:scrolled':
            // By a key when nothing moved it: the entry still says in which window.
            recordMoved(msg.mover ?? { rank: 0, kind: 'scroll', on: msg.area }, () => interactionLogger.recordSettled(
                'scroll_settled', { area: msg.area, top: msg.top, left: msg.left }, `scroll:${OVERFLOW_VIEWER}:${msg.area}`));
            break;
    }
}

/**
 * Log the gestures made in `win`: the app's own window, or one it opened as
 * `name`. Returns what stops it.
 */
export function watchWindow(win: Window, name: string = MAIN): () => void {
    const doc = win.document;
    watched.set(win, name);

    const gestureOn = (kind: ScreenGesture['kind'], target: EventTarget | null, more?: Partial<ScreenGesture> | null) =>
        newGesture(name, { kind, on: nameOf(target), ...more });

    // The page reacts to `gesture` until the current event is done with, then
    // `after` runs: from a timer, or right before the next gesture — which a
    // busy page hands over first. A key that types leaves it to the input.
    let reacting: { gesture: ScreenGesture; after?: () => void } | null = null;
    const finish = (next?: ScreenGesture) => {
        if (!reacting) return;
        const { gesture, after } = reacting;
        reacting = null;
        interactionLogger.setGesture(gesture);
        if (gesture.kind !== 'key' || next?.kind !== 'input') after?.();
        interactionLogger.setGesture(null);
    };
    const during = (gesture: ScreenGesture, after?: () => void) => {
        if (reacting?.gesture !== gesture) finish(gesture);
        interactionLogger.setGesture(gesture);
        const mine = reacting = { gesture, after };
        win.setTimeout(() => { if (reacting === mine) finish(); }, 0);
    };
    /** `gesture` is an entry of its own, whatever goes on meanwhile. */
    const recordAs = (gesture: ScreenGesture, record: () => void) => {
        const under = interactionLogger.gestureUnderWay;
        interactionLogger.setGesture(gesture);
        record();
        interactionLogger.setGesture(under);
    };

    // The window itself. Nothing tells it moved: the pointer, back in it, does.
    // The app's own is logged with the view a study opens in, another as it opens.
    let placed = name === MAIN ? JSON.stringify(placeOf(name, win)) : '';
    const movedTo = () => {
        const place = placeOf(name, win);
        const before = placed;
        placed = JSON.stringify(place);
        return placed === before ? null : place;
    };
    const onResize = () => {
        const place = movedTo();
        if (!place) return;
        const { window, x, y, width, height, frame_width, frame_height, pixel_ratio, scroll_bars, screen } = place;
        interactionLogger.recordSettled('window_placed', {
            window, x, y, width, height, frame_width, frame_height, pixel_ratio, scroll_bars, screen,
        }, `window:${name}`);
    };
    /** Its screen's density: another one leaves it its size, and only this tells. */
    const watchDensity = () => {
        win.matchMedia?.(`(resolution: ${win.devicePixelRatio}dppx)`).addEventListener('change', () => {
            if (!watched.has(win)) return;
            onResize();
            watchDensity();
        }, { once: true });
    };

    // Presses: a click, or a drag.
    let press: { gesture: ScreenGesture; since: number; x: number; y: number; target: EventTarget | null; label: string; way: PointerWay } | null = null;
    const pressEnds = () => {
        press = null;
        pressedUntil = Date.now();
    };
    const onPress = (e: PointerEvent) => {
        hadRested();
        onResize();
        if (e.button !== 0) return;
        const since = Date.now();
        const gesture = gestureOn('click', e.target, { at: pointAt(e), pressed: new Date(since).toISOString() });
        press = { gesture, since, x: e.clientX, y: e.clientY, target: e.target, label: labelOf(e.target), way: new PointerWay() };
        pressedUntil = Infinity;
        during(gesture);
    };
    /** The press, held, moves what it is on — which some views do from the first px, a click for all that. */
    const dragTo = (e: PointerEvent) => {
        if (!press) return;
        const travel = Math.hypot(e.clientX - press.x, e.clientY - press.y);
        if (!travel && !press.gesture.to) return;
        if (travel > DRAG_PX) press.gesture.kind = 'drag';
        press.gesture.to = pointAt(e);
        movers.set(win, press.gesture);
    };
    const onMouseDown = (e: MouseEvent) => {
        // The rank of the press in a double-click: the pointer event has none.
        if (press && e.detail > 1) press.gesture.count = e.detail;
    };
    const onRelease = (e: PointerEvent) => {
        pointerAt(e, true);
        if (!press) return;
        dragTo(e);
        const { gesture, since, label, way } = press;
        const along = way.take(name, since);
        if (gesture.kind === 'drag' && along) gesture.along = along;
        if (gesture.kind === 'click' && String(gesture.to) === String(gesture.at)) delete gesture.to;
        pressEnds();
        gesture.held = pressedUntil - since;
        pointed = { window: name, on: e.target, tooltip: '' };
        // The click comes right after the release.
        during(gesture, () => {
            if (interactionLogger.hasLogged(gesture)) return;
            if (gesture.kind === 'drag') interactionLogger.record('pointer_dragged', { control: gesture.on });
            else interactionLogger.record('control_clicked', { control: gesture.on, label });
        });
    };
    /** The browser keeps the pointer for itself — selected text it drags, a page a finger scrolls: no release comes. */
    const onCancel = () => pressEnds();

    const onKey = (e: KeyboardEvent) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const field = valueField(e.target);
        // In a field the caret moves, or the input says what was typed — except where the arrows pick an option.
        const picks = field?.getAttribute('role') === 'combobox';
        const moves = !field || picks || field.tagName === 'SELECT';
        // With nothing typed, a picker's Backspace takes an element picked away.
        const removes = picks && !field.value && DELETE_KEYS.includes(e.key);
        if (!COMMIT_KEYS.includes(e.key) && !(moves && MOVE_KEYS.includes(e.key)) && !removes) return;
        scrollStarts(e);
        const pressed = e.shiftKey ? `Shift+${e.key}` : e.key;
        const gesture = gestureOn('key', e.target, { key: pressed });
        during(gesture, () => {
            if (interactionLogger.hasLogged(gesture)) return;
            interactionLogger.record('key_pressed', { key: pressed, control: gesture.on });
        });
    };
    const onInput = (e: Event) => {
        const field = valueField(e.target);
        if (!field) return;
        const { value } = field;
        const gesture = gestureOn('input', field, { value });
        during(gesture, () => {
            if (interactionLogger.hasLogged(gesture)) return;
            interactionLogger.recordSettled('input_changed', { control: gesture.on, value }, `input:${name}:${gesture.on}`);
        });
    };

    // Scrolls: the operator's, not those the app makes (a card brought in
    // sight). The first area to move after a wheel turn is the one it scrolls.
    let scrolledAt = -Infinity;
    let scrolling: Element | null = null;
    const scrollStarts = (e: Event) => {
        scrolledAt = e.timeStamp;
        scrolling = null;
    };
    const onWheel = (e: WheelEvent) => {
        hadRested();
        passThrough({ time: Date.now(), window: name, at: pointAt(e), ...turnOf(e, win.innerHeight) }, false);
        const mover = movers.get(win);
        const goesOn = mover?.kind === 'scroll' && e.timeStamp - scrolledAt < SCROLL_GAP_MS;
        scrollStarts(e);
        if (goesOn) mover.at = pointAt(e);
        else movers.set(win, gestureOn('scroll', e.target, { at: pointAt(e) }));
        // What comes under the pointer is another thing, seen once it moves.
        pointer = pointed = null;
    };
    const onScroll = (e: Event) => {
        const area = asElement(e.target) ?? doc.scrollingElement;
        const goesOn = e.timeStamp - scrolledAt < SCROLL_GAP_MS && (scrolling === null || scrolling === area);
        if (!area || !(goesOn || press?.target === area)) return;
        scrolling = area;
        scrolledAt = e.timeStamp;
        const mover = movers.get(win);
        const gesture = press?.gesture ?? (mover?.kind === 'scroll' ? mover : gestureOn('scroll', area));
        const areaName = nameOf(area);
        recordAs(gesture, () => interactionLogger.recordSettled('scroll_settled', {
            area: areaName, top: Math.round(area.scrollTop), left: Math.round(area.scrollLeft),
        }, `scroll:${name}:${areaName}`));
    };

    // The pointer at rest: on something else than where the log last has it —
    // which no longer stands out, this does — or reading another hover text.
    let pointer: { at: [number, number]; since: number; target: EventTarget | null; clicked: boolean } | null = null;
    let restTimer = 0;
    const rested = () => {
        const on = pointer?.target ?? null;
        const tooltip = pointer ? hoverText(doc, on, pointer.clicked) : '';
        if (pointed && pointed.window === name && pointed.on === on && pointed.tooltip === tooltip) return;
        pointed = { window: name, on, tooltip };
        const gesture = gestureOn('hover', on, pointer && { at: pointer.at });
        recordAs(gesture, () => interactionLogger.record('pointer_rested', { control: gesture.on, tooltip }));
    };
    const atRest = () => {
        restTimer = 0;
        if (!pointer || press) return;
        const still = win.performance.now() - pointer.since;
        if (still < REST_MS) restTimer = win.setTimeout(atRest, REST_MS - still);
        else rested();
    };
    /** The pointer goes on: it may have rested meanwhile, which a page at work has not seen yet. */
    const hadRested = () => {
        if (!restTimer || !pointer || press || win.performance.now() - pointer.since < REST_MS) return;
        win.clearTimeout(restTimer);
        restTimer = 0;
        rested();
    };
    const pointerAt = (e: PointerEvent, clicked: boolean) => {
        pointer = { at: pointAt(e), since: win.performance.now(), target: e.target, clicked };
        if (!restTimer) restTimer = win.setTimeout(atRest, REST_MS);
    };
    const onMove = (e: PointerEvent) => {
        hadRested();
        pointerAt(e, false);
        if (press) {
            dragTo(e);
            press.way.pass({ time: Date.now(), window: name, at: pointAt(e) });
            return;
        }
        const under = asElement(e.target)?.closest(HOVERED) ?? null;
        passThrough({ time: Date.now(), window: name, at: pointAt(e) }, under !== over);
        over = under;
    };
    /** Into the frame of the hierarchical graph, whose page tells the rest: this one no longer hears of it. */
    const onOver = (e: PointerEvent) => {
        if (asElement(e.target)?.tagName === 'IFRAME') pointer = null;
    };
    const onLeave = () => {
        hadRested();
        pointer = null;
        if (!pointed || pointed.window === name) rested();
    };

    const listened: (() => void)[] = [];
    const listen = <E extends Event>(target: EventTarget, type: string, handler: (e: E) => void, capture = true) => {
        target.addEventListener(type, handler as EventListener, { capture, passive: true });
        listened.push(() => target.removeEventListener(type, handler as EventListener, { capture }));
    };
    const stop = () => {
        listened.forEach(unlisten => unlisten());
        if (press) pressEnds();
        watched.delete(win);
        movers.delete(win);
        if (pointed?.window === name) pointed = null;
        win.clearTimeout(restTimer);
    };
    const onClosed = () => {
        stop();
        interactionLogger.record('window_closed', { window: name });
        // Closed from a click of its own: its timers are gone with it.
        reacting = null;
        interactionLogger.setGesture(null);
    };

    listen(win, 'pointerdown', onPress);
    listen(win, 'mousedown', onMouseDown);
    listen(win, 'pointerup', onRelease);
    listen(win, 'pointercancel', onCancel);
    listen(win, 'keydown', onKey);
    listen(win, 'input', onInput);
    listen(win, 'wheel', onWheel);
    listen(win, 'touchmove', scrollStarts);
    listen(win, 'scroll', onScroll);
    listen(win, 'pointermove', onMove);
    // Before what it leaves reacts: its hover text is still there.
    listen(win, 'pointerout', hadRested);
    listen(win, 'pointerover', onOver);
    listen(win, 'resize', onResize);
    watchDensity();
    // Not in the capture phase, which each element the pointer goes through does.
    listen(doc.documentElement, 'pointerenter', onResize, false);
    listen(doc.documentElement, 'pointerleave', onLeave, false);
    if (name !== MAIN) {
        listen(win, 'pagehide', onClosed);
        onResize();
    }
    return stop;
}

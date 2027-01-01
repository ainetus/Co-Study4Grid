// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.

// What a replay does in a window besides the real mouse and keyboard, and
// what it reads there. Elements go by the names the log gives them
// (utils/screenLog.ts `nameOf`; in the hierarchical viewer,
// overflow_gestures.py's).
(() => {
    if (window.__hands) return;
    const quoted = name => `"${name.replace(/["\\]/g, '\\$&')}"`;
    const isHtml = el => el.namespaceURI?.endsWith('xhtml');
    const inViewer = window.parent !== window;
    const nameOf = inViewer
        ? target => {
            const named = target?.closest('label')?.control ?? target?.closest('[id], [data-action-id]');
            return named ? named.id || named.getAttribute('data-action-id') : '';
        }
        : target => {
            for (let el = target; el; el = el.parentElement) {
                const name = el.getAttribute('data-testid') || (isHtml(el) ? el.id : '');
                if (name) return name;
            }
            return '';
        };
    const sized = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    /** The element of that name — on screen, when several share it. */
    const named = name => {
        if (!name) return document.documentElement;
        const all = [...document.querySelectorAll(
            `[data-testid=${quoted(name)}], [id=${quoted(name)}]${inViewer ? `, [data-action-id=${quoted(name)}]` : ''}`)];
        return all.find(sized) ?? all[0] ?? null;
    };
    /** The elements the log calls `name`: that one, and those in it with no name of their own. */
    const called = (name, wanted) => {
        const at = named(name);
        return at ? [at, ...at.querySelectorAll('*')].filter(el => wanted(el) && nameOf(el) === name) : [];
    };
    const CONTROLS = 'button, a, label, summary, input, select, textarea, [role="button"], [role="tab"], [role="option"], '
        + 'g.node, g.edge, g.cs4g-pin, g.cs4g-fold-badge';
    const FIELDS = 'input, select, textarea';
    const line = text => (text ?? '').replace(/\s+/g, ' ').trim();
    const reads = (el, label) => [el.getAttribute('aria-label'), el.textContent, el.getAttribute('title'), el.getAttribute('data-attr-label')]
        .some(text => line(text) && (line(text) === label || (label.endsWith('…') && line(text).startsWith(label.slice(0, -1)))));
    /** How the control under `target` reads (utils/screenLog.ts `labelOf`; overflow_gestures.py's in the viewer). */
    const labelOf = target => {
        const control = target?.closest(inViewer ? 'button, label, input, g.node, g.edge, g.cs4g-pin, g.cs4g-fold-badge'
            : 'button, a, label, summary, input, select, textarea, [role="button"], [role="tab"], [role="option"]');
        const text = line(inViewer ? control?.getAttribute('data-attr-label') || control?.textContent || control?.title
            : control?.getAttribute('aria-label') || control?.textContent || control?.getAttribute('title'));
        return text.length > 80 ? `${text.slice(0, 79)}…` : text;
    };
    /**
     * Type in a field what changes there, as a keyboard does: where the caret
     * is — else, moved by a key the log does not tell, where the two texts
     * part. A text longer than its field shows the part the caret is in.
     * Whether the field then read `value`.
     */
    const typeIn = (field, value) => {
        const { selectionStart: from, selectionEnd: to, value: old } = field;
        if (typeof from !== 'number' || old === value) return false;
        const makes = ([a, b]) => a >= 0 && value.length >= a + old.length - b
            && value.startsWith(old.slice(0, a)) && value.endsWith(old.slice(b));
        let same = 0;
        while (same < old.length && old[same] === value[same]) same += 1;
        let after = old.length;
        while (after > same && makes([same, after - 1])) after -= 1;
        // Typed or pasted over what is selected, Backspace, Delete.
        const [a, b] = [[from, to], [from - 1, to], [from, to + 1]].find(makes) ?? [same, after];
        let read = null;
        field.addEventListener('input', () => { read = field.value; }, { capture: true, once: true });
        field.setSelectionRange(a, b);
        const typed = value.slice(a, value.length - (old.length - b));
        document.execCommand(typed ? 'insertText' : 'delete', false, typed);
        return read === value;
    };
    const native = (el, property) => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), property);
    const scrolls = el => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;

    // As the log counts it (screenLog.ts): what scrolls within that of a turn of the wheel is the operator's doing.
    const SCROLL_GAP_MS = 300;
    let wheeledAt = -Infinity;
    /** A turn of the wheel: the app zooms by itself, the browser scrolls nothing. */
    const turn = (x, y, by) => {
        wheeledAt = performance.now();
        (document.elementFromPoint(x, y) ?? document.documentElement)
            .dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, ...by }));
    };
    // One the log hears of, and nothing else: where it led is known. Listened
    // to as it is made: a window the app writes forgets the listeners it had before.
    const turnUnseen = (x, y) => {
        window.addEventListener('wheel', event => event.stopPropagation(), { capture: true, once: true });
        turn(x, y);
    };
    /** What scrolls under that name. */
    const areaOf = name => (name ? called(name, scrolls)[0] ?? named(name) : document.scrollingElement);

    // A move of the pointer to where it already was: the log hears nothing of it.
    let unheard = false;
    window.addEventListener('pointermove', event => { if (unheard) event.stopImmediatePropagation(); }, true);

    // A press that goes on, and what it did by itself: the values of the field
    // under it, and whether the browser told, as it ended, that it changed.
    let held = false;
    let slid = [];
    let changed = false;
    const onSlid = event => { slid.push(`${nameOf(event.target)} ${event.target.value}`); };
    const onChanged = () => { changed = true; };

    window.__hands = {
        unheard: on => { unheard = on; },
        /** The wheel turned at a place: by how much down, each time, and sideways in all. */
        wheel: (x, y, turns, aside) => turns.forEach((deltaY, i) => turn(x, y, { deltaY, deltaX: i ? 0 : aside })),
        /** Whether what now scrolls, or zooms, is the doing of its last turn. */
        wheeled: () => performance.now() - wheeledAt < SCROLL_GAP_MS,
        /** A press starts, that goes on while the field under it changes. */
        hold() {
            held = true;
            slid = [];
            changed = false;
            window.addEventListener('input', onSlid, true);
            window.addEventListener('change', onChanged, true);
        },
        /** It has ended: the field `name` has changed, which the browser only
         *  tells of the values it slid it to itself. */
        released(name) {
            held = false;
            if (!changed) called(name, el => el.matches(FIELDS))[0]?.dispatchEvent(new Event('change', { bubbles: true }));
        },
        /** Whether the field `name` read `value` since, the browser sliding it. */
        slid: (name, value) => slid.includes(`${name} ${value}`),
        nameAt: (x, y) => nameOf(document.elementFromPoint(x, y)),
        labelAt: (x, y) => labelOf(document.elementFromPoint(x, y)),
        has: name => named(name) !== null,
        /** Where to press the control — else the line — that reads `label` in
         *  the element `name`: it is not where it was. */
        placeOf(name, label) {
            const at = named(name);
            if (!at) return null;
            const all = label ? [at, ...at.querySelectorAll('*')].filter(el => reads(el, label) && sized(el)) : [];
            const target = all.find(el => el.matches(CONTROLS)) ?? all.at(-1) ?? at;
            target.scrollIntoView({ block: 'nearest' });
            const r = target.getBoundingClientRect();
            return [r.left + r.width / 2, r.top + r.height / 2];
        },
        /** A point a floating window is dragged by: its title bar, off its controls. */
        grip(name) {
            const frame = named(name);
            const bar = frame && [frame, ...frame.querySelectorAll('*')].find(el => getComputedStyle(el).cursor === 'move');
            if (!bar) return null;
            const r = bar.getBoundingClientRect();
            const y = r.top + r.height / 2;
            for (let x = r.left + 4; x < r.right; x += 4) {
                const under = document.elementFromPoint(x, y);
                if (under && bar.contains(under) && !under.closest(`${CONTROLS}, [role="listbox"]`)) return [x, y];
            }
            return null;
        },
        /** Give the keyboard to `name`, unless it has it. */
        focus(name) {
            if (nameOf(document.activeElement) === name || (!name && document.activeElement === document.body)) return;
            if (!name) { document.activeElement.blur(); return; }
            const [first] = called(name, el => el.matches(`${FIELDS}, button, a, [tabindex]`) && sized(el));
            first?.focus();
        },
        /** Type, slide or pick `value`, as the field itself reports it. */
        enter(name, value) {
            const fields = called(name, el => el.matches(FIELDS));
            const field = fields.find(el => el === document.activeElement) ?? fields.find(sized) ?? fields[0];
            if (!field) return false;
            if (document.activeElement !== field) field.focus();
            if (typeIn(field, value)) return true;
            native(field, 'value').set.call(field, value);
            field.dispatchEvent(new Event('input', { bubbles: true }));
            if (!held && (field.tagName === 'SELECT' || field.type === 'range')) field.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
        },
        /** Scroll `name` where the wheel, a key or a drag left it; `at`: where the wheel turned, when the log has not heard of it. */
        scroll(name, top, left, at) {
            const area = areaOf(name);
            if (!area) return false;
            if (at) turnUnseen(...at);
            area.scrollTop = top;
            area.scrollLeft = left;
            return true;
        },
        /** What a turn of the wheel scrolls by, on its way there. */
        scrollBy(name, down, aside) { areaOf(name)?.scrollBy(aside, down); },
        /** The size the operator gave a floating window from its corner. */
        resize(name, width, height) {
            const frame = named(name);
            if (!frame) return;
            const is = frame.getBoundingClientRect();
            // With its borders, or without: as the page sizes it.
            const { width: w, height: h } = getComputedStyle(frame);
            Object.assign(frame.style, { width: `${parseFloat(w) + width - is.width}px`, height: `${parseFloat(h) + height - is.height}px` });
        },
        rect(name) {
            const at = named(name);
            if (!at) return null;
            const { left, top, width, height } = at.getBoundingClientRect();
            return { x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.round(height) };
        },
        /** Go to the view the wheel or a drag left (utils/replay.ts); `at`: as `scroll`. */
        setView(selector, view, at) {
            const target = document.querySelector(selector);
            if (at) turnUnseen(...at);
            target?.dispatchEvent(new CustomEvent('cs4g:set-view', { detail: view }));
            return target !== null;
        },
        /** The same in the hierarchical viewer. */
        setViewerView(box, at) {
            if (at) turnUnseen(...at);
            window.__cs4gSetView(box, false);
        },
        send: (type, detail) => { window.dispatchEvent(new CustomEvent(type, { detail })); },
        /** The entries logged from `since` on, read without `getLog`, which ends the gestures under way. */
        logged: since => (window.__interactionLogger?.log ?? []).slice(since),
        /** Whether the app noted that by itself: its last entry of that type, or the one still settling. */
        noted(type, details) {
            const { log = [], unsettled = [] } = window.__interactionLogger ?? {};
            const last = [...unsettled].map(([, waiting]) => waiting).find(waiting => waiting.type === type)
                ?? log.findLast(entry => entry.type === type);
            // The same drag made of other steps: rounded another way.
            return !!last && Object.entries(details).every(([key, value]) =>
                (typeof value === 'number' ? Math.abs(last.details[key] - value) < 1e-6 : last.details[key] === value));
        },
        /** How many answers to the `n`th `request` the page has noted. */
        answers: (request, n) => (window.__interactionLogger?.log ?? [])
            .filter(({ type, details }) => type === 'server_answered' && details.request === request && details.n === n).length,
        /** Whether the frames in this window have their page. */
        framesLoaded: () => [...document.querySelectorAll('iframe')].every(frame => {
            const inside = frame.contentDocument;
            return !frame.src || (inside?.readyState === 'complete' && inside.location.href !== 'about:blank');
        }),
        /** The pointer out of the frame, somewhere in the app: the browser tells what it left. */
        leave(x, y) {
            const under = document.elementFromPoint(x, y) ?? document.documentElement;
            for (const [Kind, out, gone] of [[PointerEvent, 'pointerout', 'pointerleave'], [MouseEvent, 'mouseout', 'mouseleave']]) {
                under.dispatchEvent(new Kind(out, { bubbles: true, relatedTarget: null, clientX: x, clientY: y }));
                for (let el = under; el; el = el.parentElement) el.dispatchEvent(new Kind(gone, { relatedTarget: null, clientX: x, clientY: y }));
            }
        },
    };
})();

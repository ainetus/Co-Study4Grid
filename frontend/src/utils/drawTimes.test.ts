// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchDrawing } from './drawTimes';
import { interactionLogger } from './interactionLogger';

describe('watchDrawing', () => {
    let due: (() => void)[] = [];
    let hidden = false;
    const putAway = new Set<() => void>();
    const page = {
        requestAnimationFrame: (run: () => void) => due.push(run),
        document: {
            get hidden() { return hidden; },
            addEventListener: (_: string, run: () => void) => putAway.add(run),
        },
    } as unknown as Window;
    /** The next frames, each that long after the one before. */
    const frames = (...gaps: number[]) => gaps.forEach(gap => {
        vi.advanceTimersByTime(gap);
        const now = due;
        due = [];
        now.forEach(run => run());
    });
    const drawn = () => interactionLogger.getLog().map(entry => entry.drawn_ms);

    beforeEach(() => {
        vi.useFakeTimers();
        due = [];
        hidden = false;
        putAway.clear();
        interactionLogger.clear();
        watchDrawing(page);
    });
    afterEach(() => {
        interactionLogger.onEntry = null;
        vi.useRealTimers();
    });

    it('says how long the page worked before it drew what an entry changed', () => {
        interactionLogger.record('server_answered');
        // React renders, then the browser lays the diagram out: two late frames.
        frames(10, 180, 140, 16);
        expect(drawn()).toEqual([330]);
    });

    it('says nothing of what is drawn at once', () => {
        interactionLogger.record('theme_toggled');
        frames(16, 16, 60, 16);
        expect(drawn()).toEqual([undefined]);
    });

    it('stops looking once the frames come in time', () => {
        interactionLogger.record('theme_toggled');
        frames(16, 16, 16, 16);
        expect(due).toEqual([]);
        // Late for something else.
        frames(900);
        interactionLogger.record('theme_toggled');
        frames(16, 16, 16, 16);
        expect(drawn()).toEqual([undefined, undefined]);
    });

    it('counts from each entry the page works on', () => {
        interactionLogger.record('server_answered');
        vi.advanceTimersByTime(100);
        interactionLogger.record('overview_shown');
        frames(200, 16);
        expect(drawn()).toEqual([300, 200]);
    });

    it('counts nothing while the window is put away, or the machine asleep', () => {
        interactionLogger.record('server_answered');
        putAway.forEach(run => run());
        frames(5000, 16);
        hidden = true;
        interactionLogger.record('server_answered');
        expect(due).toEqual([]);
        hidden = false;
        interactionLogger.record('server_answered');
        frames(3_600_000, 16);
        expect(drawn()).toEqual([undefined, undefined, undefined]);
    });

    it('still finds the entries of a reload, once the saved log is before them', () => {
        const since = interactionLogger.startReload();
        interactionLogger.record('server_answered');
        interactionLogger.restore([{ seq: 6, timestamp: 't', type: 'config_loaded', details: {} }], since);
        frames(200, 16);
        expect(interactionLogger.getLog().map(({ seq, drawn_ms }) => [seq, drawn_ms])).toEqual([[6, undefined], [7, 200]]);
    });

    it('leaves alone what is logged once it rests: it was on screen meanwhile', () => {
        interactionLogger.recordSettled('scroll_settled', {});
        vi.advanceTimersByTime(400);
        expect(interactionLogger.getLog()).toHaveLength(1);
        expect(due).toEqual([]);
    });
});

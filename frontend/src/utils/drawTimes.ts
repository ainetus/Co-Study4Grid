// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type { InteractionLogEntry } from '../types';
import { interactionLogger } from './interactionLogger';

/** A frame this late after the one before (ms): the page was working. */
const LATE_MS = 50;
/** So many in time: nothing heavy came of the entry. */
const IN_TIME = 4;
/** Sooner than that, nobody sees the difference. */
const WORTH_MS = 100;
/** Longer than that, the machine was asleep. */
const LOST_MS = 60_000;

/** An entry whose effect may not be on screen yet. */
interface Watched {
    entry: InteractionLogEntry;
    at: number;
    /** How long after it the last late frame came; the frames in time so far. */
    drawn: number;
    inTime: number;
}

/**
 * Notes on each entry how long the page then worked before it drew what the
 * entry changed (`drawn_ms`): a diagram of the European network is on screen
 * a third of a second after its answer came, later on a slower machine. The
 * operator saw the screen from before until then, and so does a replay.
 */
export function watchDrawing(view: Window): void {
    let watched: Watched[] = [];
    let asked = false;
    let before = 0;
    const ask = () => {
        asked = true;
        view.requestAnimationFrame(onFrame);
    };
    const onFrame = () => {
        const now = Date.now();
        asked = false;
        watched = watched.filter(one => {
            const since = now - one.at;
            if (since > LOST_MS) return false;
            if (now - Math.max(before, one.at) >= LATE_MS) {
                one.drawn = since;
                return true;
            }
            // What a late frame was for is on screen as the next one comes in time.
            if (one.drawn >= WORTH_MS) one.entry.drawn_ms = one.drawn;
            return !one.drawn && ++one.inTime < IN_TIME;
        });
        before = now;
        if (watched.length) ask();
    };
    interactionLogger.onEntry = entry => {
        if (view.document.hidden) return;
        watched.push({ entry, at: Date.now(), drawn: 0, inTime: 0 });
        if (!asked) ask();
    };
    // A window put away draws nothing.
    view.document.addEventListener('visibilitychange', () => { watched = []; });
}

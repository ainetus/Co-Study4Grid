// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/**
 * Where the pointer goes, and when — in every window of the app: there is one
 * pointer. Between two gestures, what it passes over shows up on the
 * operator's screen, then goes; where it stops for less than a rest is told by
 * nothing else: the next gesture made with it takes its way along
 * (`ScreenGesture.way`). A drag has its own (`ScreenGesture.along`): what it
 * moves follows it all along. docs/features/interaction-logging.md § Gestures
 * on screen.
 */

/** How often (ms) a place is noted while the pointer moves. */
const EVERY_MS = 100;
/** Beyond, the first places are let go: nothing was pressed or read for minutes. */
const MAX_PLACES = 1000;

export interface Place {
    /** When the pointer was there (ms since the epoch). */
    time: number;
    window: string;
    at: [number, number];
    /** The wheel turned there: by how much, turn after turn (px, down), and sideways in all. */
    turns?: number[];
    aside?: number;
}

const rounded = (px: number): number => Math.round(px * 100) / 100;

export class PointerWay {
    private noted: Place[] = [];
    /** Where the pointer was last seen, when that is not noted yet. */
    private seen: Place | null = null;
    /** What was taken last. */
    private taken: Place[] = [];

    /**
     * The pointer goes through `place`. Noted every `EVERY_MS`, as it comes to
     * something else (`elsewhere`), as the wheel starts or stops turning and,
     * once it goes on, where it had stopped: a replay stops there for as long.
     */
    pass(place: Place, elsewhere = false): void {
        const { noted, seen } = this;
        let here = place;
        if (seen && (place.time - seen.time >= EVERY_MS || (seen.turns && !place.turns))) noted.push(seen);
        else if (seen?.turns && place.turns) {
            here = { ...place, turns: [...seen.turns, ...place.turns], aside: (seen.aside ?? 0) + (place.aside ?? 0) };
        }
        const last = noted.at(-1);
        const due = elsewhere || !last || last.window !== here.window || !last.turns !== !here.turns
            || here.time - last.time >= EVERY_MS;
        if (due) noted.push(here);
        this.seen = due ? null : here;
        if (noted.length > MAX_PLACES) noted.splice(0, noted.length - MAX_PLACES);
    }

    /**
     * The way so far, as the log has it, for a gesture made in `window`: each
     * place after how long since the one before — the first since `from`, else
     * at its own time. It starts again from there.
     */
    take(window: string, from?: number): string {
        const places = this.taken = this.seen ? [...this.noted, this.seen] : this.noted;
        this.noted = [];
        this.seen = null;
        return places.map(({ time, window: where, at, turns, aside }, i) => {
            const since = i ? places[i - 1].time : from;
            const when = since === undefined ? new Date(time).toISOString() : `+${Math.max(0, time - since)}`;
            const turned = turns ? `~${turns.map(rounded).join()}${aside ? `/${rounded(aside)}` : ''}` : '';
            return `${when} ${where === window ? '' : `${where}:`}${at.join()}${turned}`;
        }).join(' ');
    }

    /** What was taken last goes with the next ones, after all. */
    putBack(): void {
        this.noted.unshift(...this.taken);
        this.taken = [];
    }
}

const between = new PointerWay();

/** The pointer goes through `place`, no button down. */
export const passThrough = (place: Place, elsewhere: boolean): void => between.pass(place, elsewhere);

/**
 * The way to a gesture made in `window`, from the one before; nothing when
 * the pointer has not moved. `untold`: no entry tells of the one before, and
 * its way is a part of this one.
 */
export function wayTo(window: string, untold = false): { way?: string } {
    if (untold) between.putBack();
    const way = between.take(window);
    return way ? { way } : {};
}

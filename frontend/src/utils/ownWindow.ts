// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/**
 * One task at a time, run by the window an element is in: a tab detached to
 * its own window asks nothing of the app's, which may be behind it — a
 * browser slows the timers of such a window to one a second, and draws no
 * frame there.
 */
export interface OwnWindowTask {
    /** Whether one is due. Not when its window is no longer the element's: that one may have closed. */
    readonly due: boolean;
    /** Run `task` then; the one due before, if any, is forgotten. */
    ask(task: () => void): void;
    cancel(): void;
}

const inOwnWindow = (
    getElement: () => Element | null,
    ask: (view: Window, run: () => void) => number,
    cancel: (view: Window, id: number) => void,
): OwnWindowTask => {
    let asked: { view: Window; id: number } | null = null;
    const viewNow = () => getElement()?.ownerDocument.defaultView ?? window;
    const forget = () => {
        if (asked) cancel(asked.view, asked.id);
        asked = null;
    };
    return {
        get due() { return asked?.view === viewNow(); },
        ask(task) {
            forget();
            const mine = { view: viewNow(), id: 0 };
            asked = mine;
            mine.id = ask(mine.view, () => {
                if (asked !== mine) return;
                asked = null;
                task();
            });
        },
        cancel: forget,
    };
};

/** Once the page is done with what it is doing. */
export const soonInOwnWindow = (getElement: () => Element | null): OwnWindowTask =>
    inOwnWindow(getElement, (view, run) => view.setTimeout(run, 0), (view, id) => view.clearTimeout(id));

/** Before the window is drawn again. */
export const frameOfOwnWindow = (getElement: () => Element | null): OwnWindowTask =>
    inOwnWindow(getElement, (view, run) => view.requestAnimationFrame(run), (view, id) => view.cancelAnimationFrame(id));

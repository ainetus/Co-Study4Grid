// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { frameOfOwnWindow, soonInOwnWindow } from './ownWindow';

describe.each([
    ['soonInOwnWindow', soonInOwnWindow, 'setTimeout', 'clearTimeout'],
    ['frameOfOwnWindow', frameOfOwnWindow, 'requestAnimationFrame', 'cancelAnimationFrame'],
] as const)('%s', (_, create, asks, cancels) => {
    /** A window that runs its tasks when told, as one behind another does late or never. */
    const windowOf = () => {
        const tasks = new Map<number, () => void>();
        const document = window.document.implementation.createHTMLDocument();
        const view = {
            [asks]: vi.fn((run: () => void) => { tasks.set(tasks.size + 1, run); return tasks.size; }),
            [cancels]: vi.fn((id: number) => { tasks.delete(id); }),
        };
        Object.defineProperty(document, 'defaultView', { value: view });
        return { document, view, runAll: () => { const due = [...tasks.values()]; tasks.clear(); due.forEach(run => run()); } };
    };
    let app: ReturnType<typeof windowOf>;
    let detached: ReturnType<typeof windowOf>;
    let element: HTMLElement;

    beforeEach(() => {
        app = windowOf();
        detached = windowOf();
        element = app.document.createElement('div');
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it('runs the task on the window the element is in, wherever it went', () => {
        const task = vi.fn();
        const slot = create(() => element);
        slot.ask(task);
        expect(slot.due).toBe(true);
        app.runAll();
        expect(task).toHaveBeenCalledTimes(1);
        expect(slot.due).toBe(false);

        detached.document.body.append(element);
        slot.ask(task);
        app.runAll();
        expect(task).toHaveBeenCalledTimes(1);
        detached.runAll();
        expect(task).toHaveBeenCalledTimes(2);
    });

    it('what a window closed with is asked again of the next one', () => {
        const task = vi.fn();
        const slot = create(() => element);
        detached.document.body.append(element);
        slot.ask(task);
        app.document.body.append(element);
        expect(slot.due).toBe(false);
        slot.ask(task);
        expect(detached.view[cancels]).toHaveBeenCalledTimes(1);
        app.runAll();
        expect(task).toHaveBeenCalledTimes(1);
    });

    it('a cancelled task never runs, even when its window hands it over', () => {
        const task = vi.fn();
        const slot = create(() => element);
        slot.ask(task);
        const [run] = app.view[asks].mock.calls[0];
        slot.cancel();
        expect(slot.due).toBe(false);
        run();
        expect(task).not.toHaveBeenCalled();
    });

    it('with no element left, asks the app\'s own window', () => {
        const ask = vi.spyOn(window, asks);
        const slot = create(() => null);
        slot.ask(() => {});
        expect(ask).toHaveBeenCalledTimes(1);
        slot.cancel();
    });
});

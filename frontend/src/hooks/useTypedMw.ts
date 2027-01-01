// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// The MW typed in the rows of the Explore tab. A combination applies its
// actions as they are: one typed for an action being combined counts once that
// action is simulated with it, which is done here, without a gesture, as soon
// as the typing rests. For any other row, it waits for the row's button.

import { useCallback, useEffect, useEffectEvent, useState } from 'react';

/** Longer than between two digits: the simulation takes the MW as typed by then. */
export const TYPING_REST_MS = 800;

export interface TypedMwArgs {
    /** The actions estimated together. */
    parts: readonly string[];
    /** The MW a text sets for an action; undefined while it sets none. */
    mwOf: (id: string, text: string) => number | undefined;
    /** A simulation runs: one at a time. */
    busy: boolean;
    /** Simulate an action alone, at this MW. It tells its failures itself. */
    simulate: (id: string, mw: number) => Promise<void>;
}

export interface TypedMw {
    /** What is typed in each row, over the MW its action is at. */
    typed: Readonly<Record<string, string>>;
    typeMw: (id: string, text: string) => void;
    /** The text was simulated, or could not be: the field reads the action's MW again, unless another one was typed since. */
    settleMw: (id: string, text: string | undefined) => void;
    clearTyped: () => void;
    /** An action being combined is still to be simulated at the MW typed for it. */
    pending: boolean;
}

export function useTypedMw({ parts, mwOf, busy, simulate }: TypedMwArgs): TypedMw {
    const [typed, setTyped] = useState<Record<string, string>>({});
    const typeMw = useCallback((id: string, text: string) => setTyped(prev => ({ ...prev, [id]: text })), []);
    const settleMw = useCallback((id: string, text: string | undefined) => setTyped(prev => (
        text === undefined || prev[id] !== text
            ? prev
            : Object.fromEntries(Object.entries(prev).filter(([typedId]) => typedId !== id)))), []);
    const clearTyped = useCallback(() => setTyped({}), []);

    const next = parts.length > 1
        ? parts.find(id => typed[id] !== undefined && mwOf(id, typed[id]) !== undefined)
        : undefined;
    const text = next === undefined ? undefined : typed[next];

    const simulateNext = useEffectEvent(async () => {
        const mw = next === undefined || text === undefined ? undefined : mwOf(next, text);
        if (next === undefined || mw === undefined) return;
        await simulate(next, mw);
        settleMw(next, text);
    });
    useEffect(() => {
        if (text === undefined || busy) return;
        const timer = setTimeout(() => { void simulateNext(); }, TYPING_REST_MS);
        return () => clearTimeout(timer);
    }, [next, text, busy]);

    return { typed, typeMw, settleMw, clearTyped, pending: next !== undefined };
}

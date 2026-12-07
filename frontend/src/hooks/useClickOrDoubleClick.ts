// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useCallback, useEffect, useRef } from 'react';

/** Window within which a second click on the SAME target reads as a double-click. */
export const DOUBLE_CLICK_MS = 220;

/**
 * Tells a click from a double-click on a row of targets — the filter toggles
 * of the action rings and of the Context map's legend — so that a
 * double-click does not also run the click's action first.
 *
 * The click's action is deferred by one window; a second click on the same
 * `key` inside it cancels that action and runs `onDoubleClick` instead.
 * Targets are timed apart: clicks on two different keys never cancel each
 * other. Both actions are read from the latest render when they fire, so a
 * deferred one composes with whatever changed meanwhile.
 *
 * Returns the handler to call from each target's `onClick`.
 */
export function useClickOrDoubleClick<K>(
    onClick: (key: K) => void,
    onDoubleClick: (key: K) => void,
    windowMs: number = DOUBLE_CLICK_MS,
): (key: K) => void {
    // Synced in an effect, not during render: the timer fires a window later,
    // by which time the committed value is always there.
    const actions = useRef({ onClick, onDoubleClick });
    useEffect(() => { actions.current = { onClick, onDoubleClick }; }, [onClick, onDoubleClick]);

    const timers = useRef<Map<K, ReturnType<typeof setTimeout>>>(new Map());
    useEffect(() => {
        const pending = timers.current;
        return () => {
            pending.forEach(t => clearTimeout(t));
            pending.clear();
        };
    }, []);

    return useCallback((key: K) => {
        const pending = timers.current;
        const first = pending.get(key);
        if (first !== undefined) {
            clearTimeout(first);
            pending.delete(key);
            actions.current.onDoubleClick(key);
            return;
        }
        pending.set(key, setTimeout(() => {
            pending.delete(key);
            actions.current.onClick(key);
        }, windowMs));
    }, [windowMs]);
}

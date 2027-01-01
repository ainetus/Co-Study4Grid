// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { onReplay } from '../utils/replay';

/** What of the view outlives a study load, by name. */
type KeptView = Record<string, unknown>;

const kept = new Map<string, unknown>();
const scrolled = new Map<string, RefObject<HTMLElement | null>>();

/**
 * A `useState` for a piece of the view that outlives a study load and that
 * no event of the next study's log would say: an unfolded strip, a dismissed
 * notice. `view_state` carries them all by name (`kept`), and a replay sets
 * them, so it starts from the screen the operator had. Without a `name`, a
 * plain state.
 */
export function useKeptState<T>(name: string | undefined, initial: T): [T, Dispatch<SetStateAction<T>>] {
    const [value, setValue] = useState(initial);
    useEffect(() => {
        if (!name) return;
        kept.set(name, value);
        return () => { kept.delete(name); };
    }, [name, value]);
    useEffect(() => (name ? onReplay<KeptView>(window, 'cs4g:set-kept', given => {
        if (name in given) setValue(given[name] as T);
    }) : undefined), [name]);
    return [value, setValue];
}

/** The same for how far down `ref` is scrolled: read as `view_state` asks, nothing when it is not on screen. */
export function useKeptScroll(name: string, ref: RefObject<HTMLElement | null>): void {
    useEffect(() => {
        scrolled.set(name, ref);
        const stop = onReplay<KeptView>(window, 'cs4g:set-kept', given => {
            if (ref.current && name in given) ref.current.scrollTop = given[name] as number;
        });
        return () => {
            scrolled.delete(name);
            stop();
        };
    }, [name, ref]);
}

export const keptView = (): KeptView => Object.fromEntries([
    ...kept,
    ...[...scrolled].flatMap(([name, { current }]) => (current ? [[name, current.scrollTop] as const] : [])),
]);

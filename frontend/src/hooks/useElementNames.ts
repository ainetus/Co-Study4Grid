// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { useCallback, useState } from 'react';
import { interactionLogger } from '../utils/interactionLogger';

/**
 * The element display names (id → name: branches, generators, loads and
 * voltage levels) — the app's `nameMap`, and the interaction log's. The
 * setter hands them to the logger at once, not in an effect: the events a
 * study load records right after (its contingency, in Game Mode) already
 * read the new study's names.
 */
export function useElementNames(): readonly [Record<string, string>, (names: Record<string, string>) => void] {
    const [nameMap, setNameMapState] = useState<Record<string, string>>({});
    const setNameMap = useCallback((names: Record<string, string>) => {
        interactionLogger.setElementNames(names);
        setNameMapState(names);
    }, []);
    return [nameMap, setNameMap] as const;
}

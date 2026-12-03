// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// Overflow-graph layout-toggle domain, extracted from useDiagrams (D4,
// 2026-07). useDiagrams composes it and re-exposes its members through
// the DiagramsState facade unchanged.
//
// Hierarchical is the recommender's graph in its iframe; Geo is the same
// graph drawn by the frontend over the N-1 network diagram
// (OverflowGeoView, from GET /api/overflow-graph). Switching is a view
// change only — no server round-trip.

import { useState, useCallback, type Dispatch, type SetStateAction } from 'react';
import { interactionLogger } from '../utils/interactionLogger';

export type OverflowLayoutMode = 'hierarchical' | 'geo';

export interface OverflowLayoutState {
    overflowLayoutMode: OverflowLayoutMode;
    setOverflowLayoutMode: Dispatch<SetStateAction<OverflowLayoutMode>>;
    handleOverflowLayoutChange: (mode: OverflowLayoutMode) => void;
}

export function useOverflowLayout(): OverflowLayoutState {
    const [overflowLayoutMode, setOverflowLayoutMode] = useState<OverflowLayoutMode>('hierarchical');
    const handleOverflowLayoutChange = useCallback((mode: OverflowLayoutMode) => {
        interactionLogger.record('overflow_layout_mode_toggled', { to: mode });
        setOverflowLayoutMode(mode);
    }, []);

    return { overflowLayoutMode, setOverflowLayoutMode, handleOverflowLayoutChange };
}

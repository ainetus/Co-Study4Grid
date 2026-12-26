// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// What the server said of the actions last looked at — each one's diagram patch:
// the flows, loadings and redrawn substations that turn the mounted N-1 diagram
// into its own. Going back to one of them redraws it without asking again: from
// one card to another and back, the comparison an operator makes most.
//
// A patch is forgotten as soon as it may no longer be the state of its action:
// simulated again, another contingency, a new analysis. useDiagrams composes
// this hook (D4, 2026-07) and reads it from its action-select handler.

import { useRef, useEffect, useCallback } from 'react';
import type { DiagramPatch } from '../types';

export const KEPT_ACTION_PATCHES = 6;

export interface ActionDiagramCacheState {
    keptActionPatch: (actionId: string) => DiagramPatch | undefined;
    /** Keep an action's patch, the one looked at longest ago making room for it. */
    keepActionPatch: (actionId: string, patch: DiagramPatch) => void;
    /** Forget one action's patch, or all of them. */
    forgetActionPatches: (actionId?: string) => void;
}

export function useActionDiagramCache(selectedContingencyKey: string): ActionDiagramCacheState {
    const patchesRef = useRef<Map<string, DiagramPatch>>(new Map());

    const keptActionPatch = useCallback((actionId: string) => patchesRef.current.get(actionId), []);

    const keepActionPatch = useCallback((actionId: string, patch: DiagramPatch) => {
        const patches = patchesRef.current;
        patches.delete(actionId); // set() then puts it last, the most recent
        patches.set(actionId, patch);
        for (const oldest of patches.keys()) {
            if (patches.size <= KEPT_ACTION_PATCHES) break;
            patches.delete(oldest);
        }
    }, []);

    const forgetActionPatches = useCallback((actionId?: string) => {
        if (actionId === undefined) patchesRef.current.clear();
        else patchesRef.current.delete(actionId);
    }, []);

    useEffect(() => { forgetActionPatches(); }, [selectedContingencyKey, forgetActionPatches]);

    return { keptActionPatch, keepActionPatch, forgetActionPatches };
}

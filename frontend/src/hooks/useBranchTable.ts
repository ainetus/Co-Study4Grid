// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ActionDetail, SldTab } from '../types';
import { DEFAULT_BRANCH_FILTERS, type BranchTableFilters } from '../utils/branchTable';

export interface BranchTableControls {
    /** A card's Table button: open the table on that action — viewing it. */
    openTable: (actionId: string) => void;
    /** What `BranchTablePanel` takes from the feed. */
    panel: {
        actionId: string | null;
        details: ActionDetail | null;
        filters: BranchTableFilters;
        onFiltersChange: (next: BranchTableFilters) => void;
        onClose: () => void;
        onLocate: (branchId: string) => void;
        onOpenSld: (voltageLevelId: string) => void;
    };
}

/**
 * The feed's side of the action card's *Table* (`BranchTablePanel`): which
 * action it shows, and the filters that outlive it.
 *
 * - A card's Table button opens it on that action and views the action
 *   (unless it already is): the table and the diagram beside it show the
 *   same state.
 * - Open, it follows the card on view: viewing another card shows that
 *   action's table. Leaving every card (the action closed) keeps the last.
 * - The operator closes it; it also closes when its action leaves the
 *   feed (a new contingency, a new analysis).
 * - A row zooms the action's diagram on its branch — the card's own link;
 *   a substation opens its SLD on the Action tab — the card's location
 *   chips' gesture.
 */
export function useBranchTable({ actions, selectedActionId, onActionSelect, onAssetClick, onVlDoubleClick }: {
    actions: Record<string, ActionDetail>;
    selectedActionId: string | null;
    onActionSelect: (actionId: string | null) => void;
    onAssetClick: (actionId: string, assetName: string, tab?: 'action' | 'contingency') => void;
    onVlDoubleClick?: (actionId: string, vlName: string, forceTab?: SldTab) => void;
}): BranchTableControls {
    const [actionId, setActionId] = useState<string | null>(null);
    const [filters, setFilters] = useState<BranchTableFilters>(DEFAULT_BRANCH_FILTERS);
    const [followed, setFollowed] = useState(selectedActionId);
    if (selectedActionId !== followed) {
        setFollowed(selectedActionId);
        if (actionId != null && selectedActionId != null) setActionId(selectedActionId);
    }
    if (actionId != null && !actions[actionId]) setActionId(null);

    // Latest values for the stable callbacks the memoised cards take.
    const latest = useRef({ selectedActionId, onActionSelect, onAssetClick, onVlDoubleClick, actionId });
    useLayoutEffect(() => {
        latest.current = { selectedActionId, onActionSelect, onAssetClick, onVlDoubleClick, actionId };
    });

    const openTable = useCallback((id: string) => {
        setActionId(id);
        if (id !== latest.current.selectedActionId) latest.current.onActionSelect(id);
    }, []);
    const onClose = useCallback(() => setActionId(null), []);
    const onLocate = useCallback((branchId: string) => {
        const shown = latest.current.actionId;
        if (shown) latest.current.onAssetClick(shown, branchId, 'action');
    }, []);
    const onOpenSld = useCallback((voltageLevelId: string) => {
        const shown = latest.current.actionId;
        if (shown) latest.current.onVlDoubleClick?.(shown, voltageLevelId, 'action');
    }, []);

    return {
        openTable,
        panel: {
            actionId,
            details: actionId ? actions[actionId] ?? null : null,
            filters,
            onFiltersChange: setFilters,
            onClose,
            onLocate,
            onOpenSld,
        },
    };
}

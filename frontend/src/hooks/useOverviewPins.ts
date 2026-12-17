// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// The action pins of the Overflow Analysis & Actions tab's Geo view (the
// former Remedial action overview), filtered by the shared
// ActionOverviewFilters the action feed reads too.

import { useCallback, useMemo } from 'react';
import type { ActionDetail, ActionOverviewFilters, MetadataIndex, UnsimulatedActionScoreInfo } from '../types';
import { DEFAULT_ACTION_OVERVIEW_FILTERS, matchesActionTypeFilter } from '../utils/actionTypes';
import { pinTitles } from '../utils/actionLabels';
import {
    actionPassesOverviewFilter,
    buildActionOverviewPins,
    buildCombinedActionPins,
    buildUnsimulatedActionPins,
    type ActionPinInfo,
    type CombinedPinInfo,
} from '../utils/svg/actionPinData';

export interface OverviewPinsArgs {
    actions: Record<string, ActionDetail> | null | undefined;
    n1MetaIndex: MetadataIndex | null;
    monitoringFactor: number;
    /** Shared with the action feed; all categories and a 1.5 threshold when omitted. */
    filters?: ActionOverviewFilters;
    /** Scored-but-not-simulated ids, pinned dimmed when `filters.showUnsimulated`. */
    unsimulatedActionIds?: readonly string[];
    unsimulatedActionInfo?: Readonly<Record<string, UnsimulatedActionScoreInfo>>;
    /** Names the pins' actions as their cards do (hover text); the raw ids when omitted. */
    displayName?: (id: string) => string;
}

export interface OverviewPins {
    /** `filters` over the defaults, so a call site predating a field still matches. */
    filters: ActionOverviewFilters;
    pins: ActionPinInfo[];
    combinedPins: CombinedPinInfo[];
    unsimulatedPins: ActionPinInfo[];
}

/**
 * Combined-action constituents stay visible (dimmed) when they would be
 * filtered out on their own:
 *  1. every unitary pin is built unfiltered, so combined pins have ends;
 *  2. the combined pins that pass the filter protect their two ids;
 *  3. the unitary pins are filtered again — passing ones as they are,
 *     protected failing ones `dimmedByFilter`, the rest dropped.
 * A combined pin passes the action-type chip when EITHER constituent
 * matches: hiding a pair because one side doesn't would surprise.
 */
export function useOverviewPins({
    actions, n1MetaIndex, monitoringFactor, filters, unsimulatedActionIds, unsimulatedActionInfo, displayName,
}: OverviewPinsArgs): OverviewPins {
    const titles = useMemo(() => (displayName ? pinTitles(displayName) : null), [displayName]);
    const activeFilters = useMemo<ActionOverviewFilters>(() => {
        if (!filters) return DEFAULT_ACTION_OVERVIEW_FILTERS;
        return {
            ...DEFAULT_ACTION_OVERVIEW_FILTERS,
            ...filters,
            actionType: filters.actionType ?? DEFAULT_ACTION_OVERVIEW_FILTERS.actionType,
        };
    }, [filters]);
    const { categories, threshold, actionType, showCombinedOnly, showUnsimulated } = activeFilters;

    const passesSeverity = useCallback(
        (det: ActionDetail) => actionPassesOverviewFilter(det, monitoringFactor, categories, threshold),
        [monitoringFactor, categories, threshold],
    );
    const combinedPassesType = useCallback((action1Id: string, action2Id: string): boolean => {
        if (actionType === 'all' || !actions) return true;
        const d1 = actions[action1Id];
        const d2 = actions[action2Id];
        return (d1 ? matchesActionTypeFilter(actionType, action1Id, d1.description_unitaire, null) : false)
            || (d2 ? matchesActionTypeFilter(actionType, action2Id, d2.description_unitaire, null) : false);
    }, [actions, actionType]);

    const pins = useMemo(() => {
        if (!n1MetaIndex || !actions) return [];
        const allUnitary = buildActionOverviewPins(actions, n1MetaIndex, monitoringFactor, undefined, undefined, titles?.simulated);
        const protectedIds = new Set<string>();
        for (const cp of buildCombinedActionPins(actions, allUnitary, monitoringFactor)) {
            const det = actions[cp.pairId];
            if (det && passesSeverity(det) && combinedPassesType(cp.action1Id, cp.action2Id)) {
                protectedIds.add(cp.action1Id);
                protectedIds.add(cp.action2Id);
            }
        }
        const out: ActionPinInfo[] = [];
        for (const p of allUnitary) {
            const det = actions[p.id];
            const passes = det
                ? passesSeverity(det) && matchesActionTypeFilter(actionType, p.id, det.description_unitaire, null)
                : true;
            // Combined only: the constituents of a passing pair, dimmed —
            // context for the pair glyph, not first-class actions.
            if (showCombinedOnly) {
                if (protectedIds.has(p.id)) out.push({ ...p, dimmedByFilter: true });
            } else if (passes) {
                out.push(p);
            } else if (protectedIds.has(p.id)) {
                out.push({ ...p, dimmedByFilter: true });
            }
        }
        return out;
    }, [n1MetaIndex, actions, monitoringFactor, actionType, showCombinedOnly, passesSeverity, combinedPassesType, titles]);

    const combinedPins = useMemo(() => {
        if (!actions || pins.length === 0) return [];
        return buildCombinedActionPins(actions, pins, monitoringFactor, titles?.simulated).filter(cp => {
            const det = actions[cp.pairId];
            if (!det) return true;
            return passesSeverity(det) && combinedPassesType(cp.action1Id, cp.action2Id);
        });
    }, [actions, pins, monitoringFactor, passesSeverity, combinedPassesType, titles]);

    const unsimulatedPins = useMemo(() => {
        // Never part of a computed pair: none in Combined only.
        if (!showUnsimulated || showCombinedOnly) return [];
        if (!n1MetaIndex || !unsimulatedActionIds || unsimulatedActionIds.length === 0) return [];
        const simulatedIds = new Set(Object.keys(actions ?? {}));
        // The score table's type when known, else the id heuristics.
        const ids = actionType === 'all'
            ? unsimulatedActionIds
            : unsimulatedActionIds.filter(id => matchesActionTypeFilter(actionType, id, null, unsimulatedActionInfo?.[id]?.type ?? null));
        return buildUnsimulatedActionPins(ids, simulatedIds, n1MetaIndex, unsimulatedActionInfo, titles?.unsimulated);
    }, [showUnsimulated, showCombinedOnly, actionType, n1MetaIndex, unsimulatedActionIds, actions, unsimulatedActionInfo, titles]);

    return { filters: activeFilters, pins, combinedPins, unsimulatedPins };
}

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ActionDetail, SldTab, TabId } from '../types';
import type { LocatedRow, TableState, TableTarget } from '../utils/stateTables';

/** What the tab bar takes: which tabs offer their table, which is open. */
export interface TabTables {
    available: Record<TableState, boolean>;
    open: TableState | null;
    /** A tab's Table button: open its table, or close it. */
    onToggle: (tab: TableState) => void;
}

export interface StateTableControls {
    /** The state on view in the table window; null: closed. */
    target: TableTarget | null;
    /** The target action's details, as last simulated. */
    details: ActionDetail | null;
    tabs: TabTables;
    /** An action card's Table button: its table, the action on view. */
    openAction: (actionId: string) => void;
    onClose: () => void;
    onLocate: (row: LocatedRow) => void;
    onOpenSld: (voltageLevelId: string) => void;
}

/**
 * Which state the table window (`StateTableWindow`) shows, and what its
 * rows do.
 *
 * - A tab's ▤ opens the window on the tab's state, bringing the tab into
 *   view (unless it is, or has a window of its own); on the state already
 *   open, it closes it. An action card's ▤ opens the action's and views the
 *   action: the table and the diagram beside it show the same state.
 * - On an action, it follows the card on view: viewing another card shows
 *   that action's table; leaving every card keeps the last.
 * - The operator closes it; it also closes when its state goes — another
 *   study, the contingency cleared, the action out of the feed.
 * - A row shows its element on the state's tab — an injection by its
 *   voltage level, the only thing the network diagrams draw of it; the
 *   Context map places both. A substation opens its single-line diagram.
 */
export function useStateTable({
    actions, selectedActionId, hasContext, hasN, hasContingency, activeTab, detachedTabs,
    onTabChange, onActionSelect, onAssetClick, onLocateOnMap, onVlOpen,
}: {
    /** The feed's actions; none before a simulation. */
    actions?: Record<string, ActionDetail>;
    selectedActionId: string | null;
    /** The states that are there to read. */
    hasContext: boolean;
    hasN: boolean;
    hasContingency: boolean;
    activeTab: TabId;
    detachedTabs: Partial<Record<TabId, unknown>>;
    onTabChange: (tab: TabId) => void;
    onActionSelect: (actionId: string | null) => void;
    onAssetClick: (actionId: string, assetName: string, tab: SldTab) => void;
    onLocateOnMap: (row: LocatedRow) => void;
    onVlOpen: (actionId: string, vlName: string, forceTab: SldTab) => void;
}): StateTableControls {
    const [target, setTarget] = useState<TableTarget | null>(null);
    const [followed, setFollowed] = useState(selectedActionId);
    const available = useMemo(() => ({
        context: hasContext, n: hasN, contingency: hasContingency,
        action: selectedActionId != null && actions?.[selectedActionId] != null,
    }), [hasContext, hasN, hasContingency, selectedActionId, actions]);
    if (selectedActionId !== followed) {
        setFollowed(selectedActionId);
        if (target?.state === 'action' && selectedActionId != null) setTarget({ state: 'action', actionId: selectedActionId });
    }
    const gone = target && (target.state === 'action'
        ? target.actionId == null || !actions?.[target.actionId]
        : !available[target.state]);
    if (gone) setTarget(null);

    // Latest values for the stable callbacks (the memoised cards take one).
    const props = {
        target, selectedActionId, activeTab, detachedTabs, onTabChange, onActionSelect, onAssetClick, onLocateOnMap, onVlOpen,
    };
    const latest = useRef(props);
    useLayoutEffect(() => { latest.current = props; });

    /** Bring a tab into view, unless it already is. */
    const show = useCallback((tab: TableState) => {
        const { activeTab: active, detachedTabs: detached, onTabChange: activate } = latest.current;
        if (tab !== active && !detached[tab]) activate(tab);
    }, []);
    const onToggle = useCallback((tab: TableState) => {
        const { target: open, selectedActionId: selected } = latest.current;
        if (open?.state === tab) {
            setTarget(null);
            return;
        }
        setTarget({ state: tab, actionId: tab === 'action' ? selected : null });
        show(tab);
    }, [show]);
    const openAction = useCallback((actionId: string) => {
        setTarget({ state: 'action', actionId });
        if (actionId !== latest.current.selectedActionId) latest.current.onActionSelect(actionId);
    }, []);
    const onClose = useCallback(() => setTarget(null), []);

    const onLocate = useCallback((row: LocatedRow) => {
        const { target: open, onLocateOnMap: onMap, onAssetClick: zoom } = latest.current;
        if (open?.state === 'context') {
            show('context');
            onMap(row);
        } else if (open) {
            zoom(open.actionId ?? '', row.vl ?? row.id, open.state);
        }
    }, [show]);
    const onOpenSld = useCallback((voltageLevelId: string) => {
        const { target: open, selectedActionId: selected, onVlOpen: openSld } = latest.current;
        // The action on view goes along: the overlay's Action sub-tab needs it.
        if (open) openSld(open.actionId ?? selected ?? '', voltageLevelId, open.state === 'context' ? 'n' : open.state);
    }, []);

    const open = target?.state ?? null;
    const tabs = useMemo(() => ({ available, open, onToggle }), [available, open, onToggle]);
    return {
        target,
        details: target?.actionId ? actions?.[target.actionId] ?? null : null,
        tabs, openAction, onClose, onLocate, onOpenSld,
    };
}

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useState, useCallback, useRef, useEffect, type MutableRefObject } from 'react';
import { api } from '../api';
import type { VlOverlay, SldTab, FlowDelta, AssetDelta, TabId, VlInjection, FeederLabel, BranchLoading } from '../types';
import { interactionLogger } from '../utils/interactionLogger';
import { apiErrorMessage } from '../utils/apiError';

export interface SldOverlayState {
    vlOverlay: VlOverlay | null;
    setVlOverlay: (v: VlOverlay | null) => void;
    /**
     * Currently-applied contingency (list of element IDs). The SLD
     * fetcher reads from this ref so the overlay re-renders against
     * the same contingency the rest of the UI is showing.
     */
    selectedContingencyForSld: MutableRefObject<string[]>;
    /**
     * The overflow analysis's card (`AnalysisResult.overflow_cut_action_id`),
     * kept current by the host: the Overflow sub-tab draws its state.
     */
    overflowCutActionIdForSld: MutableRefObject<string | null>;
    /**
     * Open a voltage level's SLD. `forceTab` imposes its sub-tab. `fromTab`
     * is the diagram tab the gesture came from: the sub-tab follows it
     * rather than the main window's tab and, when that tab is detached, the
     * SLD shows in its window (`VlOverlay.hostTab`) — unless the operator
     * keeps every SLD in the main window. Absent (an action card, a lever…):
     * the main window.
     */
    handleVlDoubleClick: (actionId: string, vlName: string, forceTab?: SldTab, fromTab?: TabId) => void;
    handleOverlaySldTabChange: (sldTab: SldTab) => void;
    handleOverlayClose: () => void;
    /**
     * Re-fetch the currently-open SLD if it matches the given actionId.
     * Called after a manual re-simulation (MW edit on a load-shedding or
     * curtailment action, tap edit on a PST) so the SLD's load-state
     * highlights, flow deltas and asset deltas reflect the new backend
     * result instead of the pre-resimulation snapshot. No-op when the
     * overlay is closed or targets a different action.
     */
    refreshCurrentIfAction: (actionId: string) => void;
}

/**
 * The action whose state an SLD sub-tab draws: the overflow analysis's card
 * on Overflow, the selected action on Action; none on N / N-1.
 */
export function sldStateActionId(overlay: VlOverlay): string | null {
    if (overlay.tab === 'overflow') return overlay.overflowActionId || null;
    if (overlay.tab === 'action') return overlay.actionId || null;
    return null;
}

/** The windows an SLD can show in besides the main one. */
export interface SldWindows {
    /** Tabs living in their own window (only the keys are read). */
    detachedTabs?: Partial<Record<TabId, unknown>>;
    /** The setting: an SLD opened from a detached window shows there (default) — else in the main one. */
    inDetachedWindow?: boolean;
}

/**
 * @param activeTab              currently-visible main-window tab
 * @param liveSelectedActionId   optional live selectedActionId used as a
 *                                fallback when `vlOverlay.actionId` is
 *                                empty (e.g. the operator opened the SLD
 *                                from the N tab and THEN switched to the
 *                                "action" sub-tab of the overlay). Without
 *                                this fallback the backend rejected the
 *                                switch with "Action '' not found in
 *                                last analysis result."
 * @param windows                the detached windows an SLD may open in
 */
export function useSldOverlay(activeTab: TabId, liveSelectedActionId?: string | null, windows: SldWindows = {}): SldOverlayState {
    const { detachedTabs, inDetachedWindow = true } = windows;
    const [vlOverlay, setVlOverlay] = useState<VlOverlay | null>(null);
    // Its window went back to the main one (reattached, closed): the SLD
    // follows it — for good, detaching that tab again does not take it back.
    if (vlOverlay?.hostTab && !detachedTabs?.[vlOverlay.hostTab]) {
        setVlOverlay({ ...vlOverlay, hostTab: null });
    }
    const selectedContingencyForSld = useRef<string[]>([]);
    const overflowCutActionIdForSld = useRef<string | null>(null);
    // Mirror the selectedActionId into a ref so the fetch closure
    // can read the latest value without being re-created on every
    // action change — keeping `fetchSldVariant`'s identity stable.
    const selectedActionIdRef = useRef<string | null | undefined>(liveSelectedActionId);
    useEffect(() => { selectedActionIdRef.current = liveSelectedActionId; }, [liveSelectedActionId]);

    const fetchSldVariant = useCallback(async (vlName: string, actionId: string | null, sldTab: SldTab, contingencyElements: string[]) => {
        setVlOverlay(prev => prev ? { ...prev, loading: true, error: null, tab: sldTab } : null);
        try {
            let svgData: string;
            let metaData: string | null = null;
            let flowDeltas: Record<string, FlowDelta> | undefined;
            let reactiveFlowDeltas: Record<string, FlowDelta> | undefined;
            let assetDeltas: Record<string, AssetDelta> | undefined;
            let changedSwitches: Record<string, { from_open: boolean; to_open: boolean }> | undefined;
            let switchStates: Record<string, boolean> | undefined;
            let injections: Record<string, VlInjection> | undefined;
            let feederLabels: Record<string, FeederLabel> | undefined;
            let switchLabels: Record<string, string> | undefined;
            let branchLoading: Record<string, BranchLoading> | undefined;
            let loadingDeltas: Record<string, FlowDelta> | undefined;

            if (sldTab === 'n') {
                const res = await api.getNSld(vlName);
                svgData = res.svg;
                metaData = res.sld_metadata ?? null;
                switchStates = res.switch_states;
                injections = res.injections;
                feederLabels = res.feeder_labels;
                switchLabels = res.switch_labels;
                branchLoading = res.branch_loading;
            } else if (sldTab === 'contingency') {
                const res = await api.getContingencySld(contingencyElements, vlName);
                svgData = res.svg;
                metaData = res.sld_metadata ?? null;
                flowDeltas = res.flow_deltas;
                reactiveFlowDeltas = res.reactive_flow_deltas;
                assetDeltas = res.asset_deltas;
                switchStates = res.switch_states;
                injections = res.injections;
                feederLabels = res.feeder_labels;
                switchLabels = res.switch_labels;
                branchLoading = res.branch_loading;
                loadingDeltas = res.loading_deltas;
            } else {
                // The Overflow sub-tab draws the overflow analysis's card.
                // The Action one falls back to the live selectedActionId if
                // the overlay was opened from a tab where no action was
                // carried along (the stored `actionId` is '' in that case).
                // This prevents a backend error when the operator switches
                // to the action sub-tab AFTER opening the SLD from the N /
                // N-1 tab.
                const overflowTab = sldTab === 'overflow';
                const effectiveActionId = overflowTab
                    ? (overflowCutActionIdForSld.current ?? '')
                    : (actionId && actionId.length > 0)
                        ? actionId
                        : (selectedActionIdRef.current ?? '');
                if (!effectiveActionId) {
                    const error = overflowTab
                        ? 'No overflow analysis yet: run Analyze & Suggest first.'
                        : 'No action selected. Pick an action first and then re-open the SLD.';
                    setVlOverlay(prev => prev && prev.tab === sldTab
                        ? { ...prev, loading: false, error }
                        : prev
                    );
                    return;
                }
                const res = await api.getActionVariantSld(effectiveActionId, vlName);
                svgData = res.svg;
                metaData = res.sld_metadata ?? null;
                flowDeltas = res.flow_deltas;
                reactiveFlowDeltas = res.reactive_flow_deltas;
                assetDeltas = res.asset_deltas;
                changedSwitches = res.changed_switches;
                switchStates = res.switch_states;
                injections = res.injections;
                feederLabels = res.feeder_labels;
                switchLabels = res.switch_labels;
                branchLoading = res.branch_loading;
                loadingDeltas = res.loading_deltas;
                // Persist the resolved id back onto the overlay so
                // subsequent re-renders and highlight passes can find it
                // (`sldStateActionId`).
                setVlOverlay(prev =>
                    prev && prev.vlName === vlName && prev.tab === sldTab
                        ? (overflowTab ? { ...prev, overflowActionId: effectiveActionId } : { ...prev, actionId: effectiveActionId })
                        : prev
                );
            }
            setVlOverlay(prev =>
                prev && prev.vlName === vlName && prev.tab === sldTab
                    ? {
                        ...prev, svg: svgData, sldMetadata: metaData, loading: false,
                        flow_deltas: flowDeltas, reactive_flow_deltas: reactiveFlowDeltas, asset_deltas: assetDeltas,
                        changed_switches: changedSwitches,
                        switch_states: switchStates,
                        injections,
                        feeder_labels: feederLabels,
                        switch_labels: switchLabels,
                        branch_loading: branchLoading,
                        loading_deltas: loadingDeltas,
                    }
                    : prev
            );
        } catch (err: unknown) {
            const e = err as { response?: { data?: { detail?: string } }; message?: string };
            setVlOverlay(prev => prev && prev.tab === sldTab
                ? { ...prev, loading: false, error: apiErrorMessage(e, 'Failed to load SLD') }
                : prev
            );
        }
    }, []);

    const handleVlDoubleClick = useCallback((actionId: string, vlName: string, forceTab?: SldTab, fromTab?: TabId) => {
        // A gesture in a detached tab's window opens the SLD there, unless
        // the operator keeps every SLD in the main window.
        const hostTab = fromTab && inDetachedWindow && detachedTabs?.[fromTab] ? fromTab : null;
        interactionLogger.record('sld_overlay_opened', {
            vl_name: vlName, action_id: actionId, forced_tab: forceTab ?? null,
            from_tab: fromTab ?? null, window: hostTab,
        });
        // ``forceTab`` lets a caller (e.g. the overflow-graph pin
        // double-click) jump straight to a specific sub-tab regardless
        // of the current main-window tab. Without it we infer from the
        // tab the gesture came from — a detached window's own, else
        // ``activeTab`` — so the SLD opens on the matching variant.
        // When the parent tab is neither 'n' nor 'contingency' (e.g. 'overflow'
        // or 'overview') we'd previously default to 'action' — but
        // that strands the user on a "No action selected" placeholder
        // whenever no actionId is in flight (typical for an overflow-
        // graph node click that isn't a pin). Fall back to 'contingency' in
        // that case so the operator sees the contingency state the
        // overflow graph was built from. Once the analysis has its card,
        // Overflow Analysis & Actions opens on the state its graph
        // sketches: the Overflow sub-tab.
        const viewTab = fromTab ?? activeTab;
        let initialTab: SldTab;
        if (forceTab) {
            initialTab = forceTab;
        } else if (viewTab === 'n') {
            initialTab = 'n';
        } else if (viewTab === 'contingency') {
            initialTab = 'contingency';
        } else if (viewTab === 'overflow' && overflowCutActionIdForSld.current) {
            initialTab = 'overflow';
        } else if (actionId) {
            initialTab = 'action';
        } else {
            initialTab = 'contingency';
        }
        setVlOverlay({ vlName, actionId, svg: null, sldMetadata: null, loading: true, error: null, tab: initialTab, hostTab });
        fetchSldVariant(vlName, actionId, initialTab, selectedContingencyForSld.current);
    }, [activeTab, detachedTabs, inDetachedWindow, fetchSldVariant]);

    const handleOverlaySldTabChange = useCallback((sldTab: SldTab) => {
        if (!vlOverlay) return;
        interactionLogger.record('sld_overlay_tab_changed', { tab: sldTab, vl_name: vlOverlay.vlName });
        fetchSldVariant(vlOverlay.vlName, vlOverlay.actionId, sldTab, selectedContingencyForSld.current);
    }, [vlOverlay, fetchSldVariant]);

    const handleOverlayClose = useCallback(() => {
        interactionLogger.record('sld_overlay_closed');
        setVlOverlay(null);
    }, []);

    const refreshCurrentIfAction = useCallback((actionId: string) => {
        if (!vlOverlay || (vlOverlay.actionId !== actionId && sldStateActionId(vlOverlay) !== actionId)) return;
        fetchSldVariant(vlOverlay.vlName, vlOverlay.actionId, vlOverlay.tab, selectedContingencyForSld.current);
    }, [vlOverlay, fetchSldVariant]);

    return {
        vlOverlay,
        setVlOverlay,
        selectedContingencyForSld,
        overflowCutActionIdForSld,
        handleVlDoubleClick,
        handleOverlaySldTabChange,
        handleOverlayClose,
        refreshCurrentIfAction,
    };
}

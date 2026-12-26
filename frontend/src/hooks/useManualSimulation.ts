// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// Manual-simulation orchestration extracted from App.tsx (D4, 2026-07).
// Owns the two operator-driven "simulate this action now" flows plus the
// interactive SLD-edit state they share:
//   - `handleSimulateUnsimulatedAction` — double-click an un-simulated
//     recommender pin on the Overflow Geo view → its card;
//   - the `useSldTopologyEdit` state, the implicit edit-mode sync, the
//     debounced target-topology preview, and `handleSimulateSldEdit` —
//     turn staged breaker toggles + injection retunes into one action.
//
// Both route failures through the notification store via the injected
// `setError`.
// App keeps ownership of the collaborators (diagrams, the analysis
// result, the manual-action-added wrapper) and passes them in, so this
// stays a thin orchestrator rather than a second state hub.

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { api } from '../api';
import { interactionLogger } from '../utils/interactionLogger';
import { apiErrorMessage } from '../utils/apiError';
import { antennaAggregateContent } from '../utils/injectionActions';
import { useSldTopologyEdit, type SldTopologyEditState } from './useSldTopologyEdit';
import { sldStateActionId } from './useSldOverlay';
import type { ActionDetail, AnalysisResult } from '../types';
import type { DiagramsState } from './useDiagrams';

export interface ManualSimulationParams {
    diagrams: DiagramsState;
    selectedContingency: string[];
    result: AnalysisResult | null;
    wrappedManualActionAdded: (
        actionId: string,
        detail: ActionDetail,
        linesOverloaded: string[],
        origin?: string,
    ) => void;
    /** Notification-store error adapter (raise / clear). */
    setError: (message: string) => void;
}

export interface ManualSimulationState {
    /** Interactive SLD-edit state (breaker toggles + injection retunes). */
    sldTopologyEdit: SldTopologyEditState;
    /** True while a staged SLD edit is being simulated. */
    sldEditBusy: boolean;
    /** Canonical id of the action the open SLD is a variant of (`null` on N/N-1). */
    sldEditBaseActionId: string | null;
    /** Debounced target-topology preview SVG (null when nothing is staged). */
    sldPreview: { svg: string; metadata: string | null } | null;
    sldPreviewLoading: boolean;
    /** Double-click an un-simulated overview pin → simulate it into a card. */
    handleSimulateUnsimulatedAction: (actionId: string) => Promise<void>;
    /** Simulate the staged SLD breaker/injection edit as one manual action. */
    handleSimulateSldEdit: () => Promise<void>;
    /**
     * Simulate a coupling maneuver straight from a Game-Mode lever hint —
     * a fully-specified switch toggle at a resolved voltage level, simulated
     * into one manual-action card (no SLD staging step).
     */
    handleSimulateLever: (spec: { voltageLevelId: string; switches: Record<string, boolean> }) => Promise<void>;
}

type SimMetrics = Awaited<ReturnType<typeof api.simulateManualAction>>;
interface SimRequest {
    actionId: string;
    actionContent: Record<string, unknown> | null;
    /** Names a switch-only action by its voltage level. */
    voltageLevelId?: string;
}

/** Build the enriched ActionDetail card payload from a simulation. */
function detailFromMetrics(m: SimMetrics): ActionDetail {
    return {
        description_unitaire: m.description_unitaire,
        rho_before: m.rho_before,
        rho_after: m.rho_after,
        max_rho: m.max_rho,
        max_rho_line: m.max_rho_line,
        is_rho_reduction: m.is_rho_reduction,
        is_islanded: m.is_islanded,
        n_components: m.n_components,
        disconnected_mw: m.disconnected_mw,
        non_convergence: m.non_convergence,
        lines_overloaded_after: m.lines_overloaded_after,
        lines_overloaded_after_rho: m.lines_overloaded_after_rho,
        loading_evolution: m.loading_evolution,
        half_open_overloads: m.half_open_overloads,
        switched_branches: m.switched_branches,
        // Carry the topology so the SLD/NAD highlight marks EVERY affected
        // feeder (e.g. a redispatch AND a load shedding at the same VL).
        action_topology: m.action_topology,
        load_shedding_details: m.load_shedding_details,
        curtailment_details: m.curtailment_details,
        redispatch_details: m.redispatch_details,
        pst_details: m.pst_details,
    };
}

export function useManualSimulation(params: ManualSimulationParams): ManualSimulationState {
    const { diagrams, selectedContingency, result, wrappedManualActionAdded, setError } = params;

    // Every flow below: simulate, then register the card under the id the
    // backend stored the action by (it sorts the parts of a combined "+" id),
    // so that every later lookup matches. The card does not wait for a diagram:
    // registering it selects it, and the selection fetches its light one
    // (useDiagrams.handleActionSelect), as for a suggested card.
    const simulateToCard = useCallback(
        async (req: SimRequest, origin: string, beforeCard?: (registeredId: string) => void): Promise<void> => {
            const metrics = await api.simulateManualAction(
                req.actionId, selectedContingency, req.actionContent, result?.lines_overloaded ?? null,
                null, null, req.voltageLevelId);
            const registeredId = metrics.action_id || req.actionId;
            beforeCard?.(registeredId);
            wrappedManualActionAdded(registeredId, detailFromMetrics(metrics), metrics.lines_overloaded || [], origin);
        },
        [selectedContingency, result?.lines_overloaded, wrappedManualActionAdded],
    );

    const handleSimulateUnsimulatedAction = useCallback(
        async (actionId: string) => {
            if (selectedContingency.length === 0) {
                setError('Select a contingency first.');
                return;
            }
            try {
                // An unsimulated pin is a scored-but-not-yet-materialised action
                // from the recommender's score table — the operator only triggered
                // its simulation, so its provenance is the model that scored it,
                // NOT "user".
                await simulateToCard({
                    actionId,
                    // An evacuation-antenna aggregate names its antenna, not a
                    // generator: send its generators so it still simulates
                    // after a session reload. Null for any other action.
                    actionContent: antennaAggregateContent(result?.action_scores, actionId),
                }, result?.active_model || 'expert');
            } catch (e: unknown) {
                console.error('Unsimulated pin simulation failed:', e);
                setError(apiErrorMessage(e, 'Simulation failed'));
            }
        },
        [selectedContingency.length, result?.active_model, result?.action_scores, simulateToCard, setError],
    );

    const handleSimulateLever = useCallback(
        async (spec: { voltageLevelId: string; switches: Record<string, boolean> }) => {
            const { voltageLevelId, switches } = spec;
            if (Object.keys(switches).length === 0) return;
            if (selectedContingency.length === 0) {
                setError('Select a contingency first.');
                return;
            }
            const actionId = `user_topo_${voltageLevelId}_${Date.now()}`;
            interactionLogger.record('sld_topology_simulated', {
                voltage_level_id: voltageLevelId, switches, source: 'game_lever',
            });
            try {
                await simulateToCard({ actionId, actionContent: { switches }, voltageLevelId }, 'user');
            } catch (e: unknown) {
                console.error('Lever maneuver simulation failed:', e);
                setError(apiErrorMessage(e, 'Simulation failed'));
            }
        },
        [selectedContingency.length, simulateToCard, setError],
    );

    // Interactive SLD topology edit (useSldTopologyEdit). The baseline is
    // the ``switch_states`` map the backend stamps on every SLD response;
    // the hook drops stale toggles when it changes (VL switch, tab switch,
    // action variant change).
    const sldTopologyEdit = useSldTopologyEdit(diagrams.vlOverlay?.switch_states, diagrams.vlOverlay?.injections);
    const [sldEditBusy, setSldEditBusy] = useState(false);
    // Edit mode is implicit: an open SLD on an editable tab (operable
    // switches or editable injections, never the N state) is always
    // editable, and closing the overlay returns it to read-only. There is
    // no user-facing toggle — the operator manipulates breakers / loads /
    // generators straight from the opened diagram.
    useEffect(() => {
        const ov = diagrams.vlOverlay;
        // Don't churn editMode during a re-fetch flash (a tab switch sets
        // `loading` true before the new switch_states / injections arrive).
        if (ov && ov.loading) return;
        const editable = !!ov && ov.tab !== 'n' && (
            (!!ov.switch_states && Object.keys(ov.switch_states).length > 0)
            || (!!ov.injections && Object.keys(ov.injections).length > 0)
        );
        if (editable && !sldTopologyEdit.editMode) sldTopologyEdit.setEditMode(true);
        else if (!editable && sldTopologyEdit.editMode) sldTopologyEdit.setEditMode(false);
        // `setEditMode` is a stable useCallback; `editMode` is read to avoid a
        // redundant set. Depending on the whole `sldTopologyEdit` object
        // (recreated each render) would only add churn.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [diagrams.vlOverlay, sldTopologyEdit.setEditMode, sldTopologyEdit.editMode]);
    // Edited on a post-action SLD (Action, or the overflow analysis's state on
    // Overflow), the manoeuvre combines with that action.
    const sldEditBaseActionId = useMemo(
        () => diagrams.vlOverlay ? sldStateActionId(diagrams.vlOverlay) : null,
        [diagrams.vlOverlay]);

    // Target-topology preview: when the operator has staged switch toggles,
    // fetch a re-rendered SLD (target switch states + topological-colouring
    // connectivity, no load flow) and show it in place of the baseline.
    // Debounced so dragging through several toggles fires one request; a
    // sequence guard drops stale responses.
    const [sldPreview, setSldPreview] = useState<{ svg: string; metadata: string | null } | null>(null);
    const [sldPreviewLoading, setSldPreviewLoading] = useState(false);
    const sldPreviewSeqRef = useRef(0);
    const changedSwitchesKey = useMemo(
        () => JSON.stringify(sldTopologyEdit.changedSwitches),
        [sldTopologyEdit.changedSwitches],
    );
    useEffect(() => {
        const overlay = diagrams.vlOverlay;
        const switches = sldTopologyEdit.changedSwitches;
        const vlName = overlay?.vlName;
        if (!overlay || !sldTopologyEdit.editMode || !vlName || Object.keys(switches).length === 0) {
            setSldPreview(null);
            setSldPreviewLoading(false);
            return;
        }
        const seq = ++sldPreviewSeqRef.current;
        setSldPreviewLoading(true);
        const timer = setTimeout(async () => {
            try {
                const res = await api.getSldTopologyPreview({
                    voltageLevelId: vlName,
                    disconnectedElements: selectedContingency,
                    switches,
                    baseActionId: sldEditBaseActionId,
                });
                if (seq !== sldPreviewSeqRef.current) return;
                setSldPreview({ svg: res.svg, metadata: res.sld_metadata ?? null });
            } catch (e) {
                if (seq !== sldPreviewSeqRef.current) return;
                console.error('SLD topology preview failed:', e);
                setSldPreview(null);
                setError(apiErrorMessage(e, 'Topology preview failed'));
            } finally {
                if (seq === sldPreviewSeqRef.current) setSldPreviewLoading(false);
            }
        }, 280);
        return () => clearTimeout(timer);
        // changedSwitchesKey captures the switches dict by value; vlName +
        // editMode + baseAction are the other inputs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [changedSwitchesKey, sldTopologyEdit.editMode, diagrams.vlOverlay?.vlName, sldEditBaseActionId, selectedContingency]);

    const handleSimulateSldEdit = useCallback(async () => {
        const overlay = diagrams.vlOverlay;
        const switches = sldTopologyEdit.changedSwitches;
        const injections = sldTopologyEdit.changedInjections;
        const hasSwitches = Object.keys(switches).length > 0;
        const hasInjections = Object.keys(injections).length > 0;
        if (!overlay || (!hasSwitches && !hasInjections)) return;
        if (selectedContingency.length === 0) {
            setError('Select a contingency first.');
            return;
        }
        const vlName = overlay.vlName;
        const ts = Date.now();
        const userPart = `user_topo_${vlName}_${ts}`;
        const baseActionId = sldEditBaseActionId;
        const actionId = baseActionId ? `${baseActionId}+${userPart}` : userPart;
        // Split the staged injection retunes into the per-kind content keys the
        // backend expects (gens_p / loads_p → set_gen_p / set_load_p).
        const gensP: Record<string, number> = {};
        const loadsP: Record<string, number> = {};
        for (const ic of sldTopologyEdit.injectionChanges) {
            if (ic.kind === 'generator') gensP[ic.equipmentId] = ic.targetP;
            else loadsP[ic.equipmentId] = ic.targetP;
        }
        const actionContent: {
            switches?: Record<string, boolean>;
            gens_p?: Record<string, number>;
            loads_p?: Record<string, number>;
        } = {};
        if (hasSwitches) actionContent.switches = switches;
        if (Object.keys(gensP).length > 0) actionContent.gens_p = gensP;
        if (Object.keys(loadsP).length > 0) actionContent.loads_p = loadsP;
        interactionLogger.record('sld_topology_simulated', {
            voltage_level_id: vlName,
            switches,
            injections,
            combined_with: baseActionId,
        });
        setSldEditBusy(true);
        try {
            await simulateToCard({ actionId, actionContent, voltageLevelId: vlName }, 'user', (registeredId) => {
                sldTopologyEdit.reset();
                sldTopologyEdit.setEditMode(false);
                // Switch the SLD overlay straight to the ACTION tab for the
                // freshly-computed action so the operator sees the post-action
                // state instead of staying on N-1 — in the same window. Asked
                // for before the card fetches its network diagram: the backend
                // draws one at a time, and this is the one looked at.
                diagrams.reopenSld(registeredId, vlName, 'action', overlay.hostTab ?? undefined);
            });
        } catch (e: unknown) {
            console.error('SLD topology edit simulation failed:', e);
            setError(apiErrorMessage(e, 'Simulation failed'));
        } finally {
            setSldEditBusy(false);
        }
    }, [
        diagrams, sldTopologyEdit, selectedContingency.length, sldEditBaseActionId,
        simulateToCard, setError,
    ]);

    return {
        sldTopologyEdit,
        sldEditBusy,
        sldEditBaseActionId,
        sldPreview,
        sldPreviewLoading,
        handleSimulateUnsimulatedAction,
        handleSimulateSldEdit,
        handleSimulateLever,
    };
}

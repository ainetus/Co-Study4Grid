// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useManualSimulation, type ManualSimulationParams } from './useManualSimulation';
import type { DiagramsState } from './useDiagrams';
import type { AnalysisResult, VlOverlay } from '../types';

const mockSimulate = vi.fn();
const mockGetSldTopologyPreview = vi.fn();

vi.mock('../api', () => ({
    api: {
        simulateManualAction: (...args: unknown[]) => mockSimulate(...args),
        getSldTopologyPreview: (...args: unknown[]) => mockGetSldTopologyPreview(...args),
    },
}));

function makeDiagrams(overrides: Partial<DiagramsState> = {}): DiagramsState {
    return {
        vlOverlay: null,
        reopenSld: vi.fn(),
        ...overrides,
    } as unknown as DiagramsState;
}

function makeParams(overrides: Partial<ManualSimulationParams> = {}): ManualSimulationParams {
    return {
        diagrams: makeDiagrams(),
        selectedContingency: ['LINE_X'],
        result: null,
        wrappedManualActionAdded: vi.fn(),
        setError: vi.fn(),
        ...overrides,
    };
}

function overlay(partial: Partial<VlOverlay>): VlOverlay {
    return {
        vlName: 'VL', actionId: null, svg: null, sldMetadata: null,
        loading: false, error: null, tab: 'n-1',
        ...partial,
    } as VlOverlay;
}

describe('useManualSimulation', () => {
    beforeEach(() => { vi.clearAllMocks(); });

    describe('handleSimulateUnsimulatedAction', () => {
        it('errors (no API call) when no contingency is selected', async () => {
            const setError = vi.fn();
            const { result } = renderHook(() =>
                useManualSimulation(makeParams({ selectedContingency: [], setError })));

            await act(async () => { await result.current.handleSimulateUnsimulatedAction('ACT'); });

            expect(setError).toHaveBeenCalledWith('Select a contingency first.');
            expect(mockSimulate).not.toHaveBeenCalled();
        });

        it('registers the card as soon as the simulation answers, with model provenance', async () => {
            const wrappedManualActionAdded = vi.fn();
            mockSimulate.mockResolvedValue({
                action_id: 'ACT', description_unitaire: 'd', rho_before: [1], rho_after: [0.9], max_rho: 0.9,
                max_rho_line: 'LINE_1', is_rho_reduction: true, lines_overloaded: ['LINE_1'],
            });
            const { result } = renderHook(() => useManualSimulation(makeParams({
                wrappedManualActionAdded,
                result: { active_model: 'random', lines_overloaded: ['LINE_1'] } as unknown as AnalysisResult,
            })));

            await act(async () => { await result.current.handleSimulateUnsimulatedAction('ACT'); });

            expect(mockSimulate).toHaveBeenCalledWith('ACT', ['LINE_X'], null, ['LINE_1'], null, null, undefined);
            // Provenance = the model that scored the pin, not "user".
            expect(wrappedManualActionAdded).toHaveBeenCalledWith(
                'ACT', expect.objectContaining({ max_rho_line: 'LINE_1' }), ['LINE_1'], 'random',
            );
        });

        it('surfaces what the backend refused via setError', async () => {
            const setError = vi.fn();
            mockSimulate.mockRejectedValue({ response: { data: { detail: 'boom' } } });
            const { result } = renderHook(() => useManualSimulation(makeParams({ setError })));

            await act(async () => { await result.current.handleSimulateUnsimulatedAction('ACT'); });

            expect(setError).toHaveBeenCalledWith('boom');
        });

        it('sends an antenna aggregate its generators, read from the score params', async () => {
            // `curtail_<antenna_id>` names its antenna, not a generator: after a
            // session reload the backend could not rebuild it from the id alone.
            mockSimulate.mockResolvedValue({ action_id: 'curtail_EVAC_A_1' });
            const scores = {
                renewable_curtailment: {
                    scores: { curtail_EVAC_A_1: 0.8, curtail_WIND_A: 0.9 },
                    params: {
                        curtail_EVAC_A_1: { gen_names: ['WIND_A', 'WIND_B'], target_p_MW: { WIND_A: 81, WIND_B: 27 } },
                        curtail_WIND_A: { gen_name: 'WIND_A', target_p_MW: 0 },
                    },
                },
            };
            const { result } = renderHook(() => useManualSimulation(makeParams({
                result: { action_scores: scores } as unknown as AnalysisResult,
            })));

            await act(async () => { await result.current.handleSimulateUnsimulatedAction('curtail_EVAC_A_1'); });
            await act(async () => { await result.current.handleSimulateUnsimulatedAction('curtail_WIND_A'); });

            expect(mockSimulate.mock.calls[0].slice(0, 3)).toEqual([
                'curtail_EVAC_A_1', ['LINE_X'], { gens_p: { WIND_A: 81, WIND_B: 27 } },
            ]);
            expect(mockSimulate.mock.calls[1][2]).toBeNull();
        });
    });

    describe('handleSimulateLever', () => {
        it('is a no-op when no switches are staged', async () => {
            const { result } = renderHook(() => useManualSimulation(makeParams()));

            await act(async () => { await result.current.handleSimulateLever({ voltageLevelId: 'VL1', switches: {} }); });

            expect(mockSimulate).not.toHaveBeenCalled();
        });

        it('errors (no API call) when no contingency is selected', async () => {
            const setError = vi.fn();
            const { result } = renderHook(() =>
                useManualSimulation(makeParams({ selectedContingency: [], setError })));

            await act(async () => {
                await result.current.handleSimulateLever({ voltageLevelId: 'VL1', switches: { SW: true } });
            });

            expect(setError).toHaveBeenCalledWith('Select a contingency first.');
            expect(mockSimulate).not.toHaveBeenCalled();
        });

        it('simulates the coupling maneuver and registers a user-provenance card', async () => {
            const wrappedManualActionAdded = vi.fn();
            mockSimulate.mockResolvedValue({
                action_id: 'user_topo_VL1_1', description_unitaire: 'coupling', rho_before: [1], rho_after: [0.8],
                max_rho: 0.8, max_rho_line: 'LINE_1', is_rho_reduction: true, lines_overloaded: [],
            });
            const { result } = renderHook(() => useManualSimulation(makeParams({ wrappedManualActionAdded })));

            await act(async () => {
                await result.current.handleSimulateLever({ voltageLevelId: 'VL1', switches: { SW_A: true } });
            });

            // Request carries the switch content + the resolved VL id.
            expect(mockSimulate).toHaveBeenCalledWith(
                expect.stringMatching(/^user_topo_VL1_\d+$/), ['LINE_X'], { switches: { SW_A: true } }, null, null, null, 'VL1');
            // Card registered under the backend-canonical id with 'user' provenance.
            expect(wrappedManualActionAdded).toHaveBeenCalledWith(
                'user_topo_VL1_1', expect.objectContaining({ max_rho: 0.8 }), [], 'user',
            );
        });

        it('surfaces what the backend refused via setError and registers no card', async () => {
            const setError = vi.fn();
            const wrappedManualActionAdded = vi.fn();
            mockSimulate.mockRejectedValue({ response: { data: { detail: 'islanded' } } });
            const { result } = renderHook(() =>
                useManualSimulation(makeParams({ setError, wrappedManualActionAdded })));

            await act(async () => {
                await result.current.handleSimulateLever({ voltageLevelId: 'VL1', switches: { SW_A: true } });
            });

            expect(setError).toHaveBeenCalledWith('islanded');
            expect(wrappedManualActionAdded).not.toHaveBeenCalled();
        });
    });

    describe('handleSimulateSldEdit', () => {
        it('is a no-op when nothing is staged', async () => {
            const { result } = renderHook(() =>
                useManualSimulation(makeParams({ diagrams: makeDiagrams({ vlOverlay: overlay({ tab: 'action' }) }) })));

            await act(async () => { await result.current.handleSimulateSldEdit(); });

            expect(mockSimulate).not.toHaveBeenCalled();
        });

        it("opens the state after in the same SLD, asked for before the card's network diagram", async () => {
            const calls: string[] = [];
            const reopenSld = vi.fn((id: string) => { calls.push(`sld ${id}`); });
            const wrappedManualActionAdded = vi.fn((id: string) => { calls.push(`card ${id}`); });
            // The backend orders the parts of a combined id its own way.
            mockSimulate.mockResolvedValue({ action_id: 'ACT_1+user_topo_VL_1', max_rho: 0.8, lines_overloaded: [] });
            const params = makeParams({
                diagrams: makeDiagrams({
                    vlOverlay: overlay({ tab: 'action', actionId: 'ACT_1', switch_states: { SW: false }, hostTab: 'action' }),
                    reopenSld,
                }),
                wrappedManualActionAdded,
            });
            const { result } = renderHook(() => useManualSimulation(params));
            act(() => { result.current.sldTopologyEdit.setEditMode(true); });
            act(() => { result.current.sldTopologyEdit.toggleSwitch('SW'); });

            await act(async () => { await result.current.handleSimulateSldEdit(); });

            expect(mockSimulate).toHaveBeenCalledWith(
                expect.stringMatching(/^ACT_1\+user_topo_VL_\d+$/), ['LINE_X'], { switches: { SW: true } }, null, null, null, 'VL');
            expect(calls).toEqual(['sld ACT_1+user_topo_VL_1', 'card ACT_1+user_topo_VL_1']);
            expect(reopenSld).toHaveBeenCalledWith('ACT_1+user_topo_VL_1', 'VL', 'action', 'action');
            expect(result.current.sldTopologyEdit.pendingStates).toEqual({});
            expect(result.current.sldEditBusy).toBe(false);
        });
    });

    describe('sldEditBaseActionId', () => {
        it('is null off the action tab and the action id on it', () => {
            const { result, rerender } = renderHook(
                ({ ov }: { ov: VlOverlay }) => useManualSimulation(makeParams({ diagrams: makeDiagrams({ vlOverlay: ov }) })),
                { initialProps: { ov: overlay({ tab: 'n-1', actionId: 'X' }) } },
            );
            expect(result.current.sldEditBaseActionId).toBeNull();

            rerender({ ov: overlay({ tab: 'action', actionId: 'ACT_1' }) });
            expect(result.current.sldEditBaseActionId).toBe('ACT_1');

        });
    });
});

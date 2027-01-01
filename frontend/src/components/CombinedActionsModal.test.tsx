// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study. 

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import CombinedActionsModal from './CombinedActionsModal';
import { api } from '../api';
import type { ActionDetail, ActionTopology, AnalysisResult, CombinedAction } from '../types';
import { SELECTION_REST_MS } from '../hooks/useCombinationEstimate';
import { TYPING_REST_MS } from '../hooks/useTypedMw';
import { interactionLogger } from '../utils/interactionLogger';

type SimulateResult = Awaited<ReturnType<typeof api.simulateManualAction>>;

describe('CombinedActionsModal', () => {
    const mockAnalysisResult: AnalysisResult = {
        actions: {
            'act1': { description_unitaire: 'Action 1', max_rho: 0.8, rho_before: [0.8], rho_after: [0.7], max_rho_line: 'L1', is_rho_reduction: true, action_topology: { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} } },
            'act2': { description_unitaire: 'Action 2', max_rho: 0.9, rho_before: [0.9], rho_after: [0.8], max_rho_line: 'L2', is_rho_reduction: true, action_topology: { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} } },
            'act3': { description_unitaire: 'Action 3', max_rho: 0.85, rho_before: [0.85], rho_after: [0.8], max_rho_line: 'L3', is_rho_reduction: true, action_topology: { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} } },
        },
        combined_actions: {
            'act1+act2': {
                action_ids: ['act1', 'act2'],
                betas: [1.0, 0.9],
                max_rho: 0.75,
                max_rho_line: 'L3_EST',
                is_rho_reduction: true,
            }
        },
        action_scores: {
            'disco': { scores: { 'act1': 10, 'act2': 20, 'act3': 15 } }
        },
        lines_overloaded: [],
        message: 'done',
        dc_fallback: false,
        pdf_path: null,
        pdf_url: null,
    };

    const defaultProps = {
        isOpen: true,
        onClose: vi.fn(),
        analysisResult: mockAnalysisResult,
        disconnectedElement: ['L_FAULTY'],
        onSimulateCombined: vi.fn(),
        onSimulateSingleAction: vi.fn(),
    };

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(api, 'computeSuperposition').mockImplementation(async ids => estimateOf(ids));
        vi.spyOn(api, 'simulateManualAction').mockImplementation(() => Promise.resolve({} as unknown as SimulateResult));
    });

    afterEach(() => {
        cleanup();
    });

    const getExploreTab = () => screen.getByTestId('tab-explore');

    const estimateOf = (ids: readonly string[], max_rho = 0.66): CombinedAction => ({
        action_ids: [...ids], betas: ids.map(() => 1), max_rho, max_rho_line: 'L_FLY', is_rho_reduction: true,
    });
    const simulationOf = (id: string, over: Partial<SimulateResult> = {}) => ({
        action_id: id, description_unitaire: `Simulated ${id}`, rho_before: [0.8], rho_after: [0.73], max_rho: 0.73, max_rho_line: 'L3_SIM',
        is_rho_reduction: true, is_islanded: false, non_convergence: null, lines_overloaded: [], is_estimated: false, ...over,
    }) as SimulateResult;
    /** Selects the actions in the Explore tab, by a click on their row. */
    const select = (...ids: string[]) => {
        fireEvent.click(getExploreTab());
        for (const id of ids) fireEvent.click(within(screen.getByTestId('explore-pairs-scroll')).getByTestId(`explore-name-${id}`));
    };
    const card = () => screen.getByTestId('comparison-card');
    const topology = (over: Partial<ActionTopology> = {}): ActionTopology => ({
        lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {}, ...over,
    });

    it('renders and shows the computed combinations by default', () => {
        render(<CombinedActionsModal {...defaultProps} />);
        expect(screen.getByText('Computed Combinations')).toBeInTheDocument();
        expect(screen.getByText('75.0%')).toBeInTheDocument();
    });

    it('lists the combinations the operator simulated, not the overflow analysis\'s card', () => {
        const simulated = (description: string, extra = {}) => ({
            description_unitaire: description, max_rho: 0.6, rho_before: [0.9], rho_after: [0.6],
            max_rho_line: 'L1', is_rho_reduction: true, ...extra,
        });
        const analysisResult: AnalysisResult = {
            ...mockAnalysisResult,
            actions: {
                ...mockAnalysisResult.actions,
                'act1+act3': simulated('[COMBINED] Action 1 + Action 3', { estimated_max_rho: 0.61, estimated_max_rho_line: 'L_FLY' }),
                'act1+act2+act3': simulated('[COMBINED] all three'),
                'disco_L5+disco_L6': simulated('Overflow analysis: cut', { origin: 'overflow_analysis' }),
            },
        };
        render(<CombinedActionsModal {...defaultProps} analysisResult={analysisResult} />);
        // One simulated from the Explore tab reads with the estimate it was
        // simulated on; one simulated without any, with none.
        const row = (id: string) => screen.getByTestId(`pair-${id}-action1`).closest('tr')!;
        expect(row('act1+act3')).toHaveTextContent('61.0%');
        expect(row('act1+act3').cells[3]).toHaveTextContent('60.0%');
        expect(within(row('act1+act2+act3')).getAllByTestId(/-action\d$/).map(name => name.textContent)).toEqual(['act1', 'act2', 'act3']);
        expect(row('act1+act2+act3').cells[1]).toHaveTextContent('—');
        expect(screen.queryByText('disco_L5')).toBeNull();
        expect(screen.queryByText('disco_L6')).toBeNull();
    });

    it('hides the computed combinations whose max-ρ exceeds the Max-loading threshold', async () => {
        // The Max-loading spinner in the shared ActionFilterRings
        // must filter the computed table the same way it
        // filters the unitary score tables. The fixture's only pair
        // is "estimated-only" (not simulated), so the threshold
        // falls back to its estimate, 0.75 (the
        // 75.0 % the table renders by default). Setting the
        // threshold to 70 % (0.70) must hide it; bumping it back to
        // 100 % must restore the row.
        render(<CombinedActionsModal {...defaultProps} />);
        expect(screen.getByText('75.0%')).toBeInTheDocument();
        const input = screen.getByTestId('sidebar-filter-threshold-input') as HTMLInputElement;
        fireEvent.change(input, { target: { value: '70' } });
        expect(screen.queryByText('75.0%')).not.toBeInTheDocument();
        fireEvent.change(input, { target: { value: '100' } });
        expect(screen.getByText('75.0%')).toBeInTheDocument();
    });

    it('filters actions by category including LS in explore tab', async () => {
        const resultWithTypes: AnalysisResult = {
            ...mockAnalysisResult,
            actions: {
                ...mockAnalysisResult.actions,
                'disco1': { description_unitaire: 'Disco 1', max_rho: 0.8, rho_before: [0.8], rho_after: [0.7], max_rho_line: 'L1', is_rho_reduction: true, action_topology: { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} } },
                'reco1': { description_unitaire: 'Reco 1', max_rho: 0.9, rho_before: [0.9], rho_after: [0.8], max_rho_line: 'L2', is_rho_reduction: true, action_topology: { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} } },
                'ls1': { description_unitaire: 'LS 1', max_rho: 0.7, rho_before: [0.7], rho_after: [0.6], max_rho_line: 'L1', is_rho_reduction: true, action_topology: { loads_bus: { 'L1': -1 }, lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {} } },
            },
            action_scores: {
                'disco': { scores: { 'disco1': 10 } },
                'reco': { scores: { 'reco1': 20 } },
                'load_shedding': { scores: { 'ls1': 5 } }
            }
        };

        render(<CombinedActionsModal {...defaultProps} analysisResult={resultWithTypes as AnalysisResult} />);
        fireEvent.click(getExploreTab());

        // Filter for disconnections via the shared action-type ring in
        // the modal header (drives BOTH tabs).
        fireEvent.click(screen.getByTestId('sidebar-filter-type-disco'));
        expect(screen.getByText('disco1')).toBeInTheDocument();
        expect(screen.queryByText('reco1')).not.toBeInTheDocument();

        // Filter for load shedding.
        fireEvent.click(screen.getByTestId('sidebar-filter-type-ls'));
        expect(screen.getByText('ls1')).toBeInTheDocument();
        expect(screen.queryByText('disco1')).not.toBeInTheDocument();
    });

    it('shows all actions in explore tab by default (no filter active)', () => {
        const resultWithTypes: AnalysisResult = {
            ...mockAnalysisResult,
            actions: {
                ...mockAnalysisResult.actions,
                'disco1': { description_unitaire: 'Disco 1', max_rho: 0.8, rho_before: [0.8], rho_after: [0.7], max_rho_line: 'L1', is_rho_reduction: true, action_topology: { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} } },
                'reco1': { description_unitaire: 'Reco 1', max_rho: 0.9, rho_before: [0.9], rho_after: [0.8], max_rho_line: 'L2', is_rho_reduction: true, action_topology: { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} } },
            },
            action_scores: {
                'disco': { scores: { 'disco1': 10 } },
                'reco': { scores: { 'reco1': 20 } },
            },
        };
        render(<CombinedActionsModal {...defaultProps} analysisResult={resultWithTypes} />);
        fireEvent.click(getExploreTab());
        expect(screen.getByText('disco1')).toBeInTheDocument();
        expect(screen.getByText('reco1')).toBeInTheDocument();
    });

    it('renders the shared filter rings in the modal header for the explore tab', () => {
        render(<CombinedActionsModal {...defaultProps} />);
        fireEvent.click(getExploreTab());
        expect(screen.getByTestId('sidebar-action-filters')).toBeInTheDocument();
        const discoToggle = screen.getByTestId('sidebar-filter-type-disco');
        expect(discoToggle).toBeInTheDocument();
        // Clicking should not throw and should update the shared filter.
        expect(() => fireEvent.click(discoToggle)).not.toThrow();
        expect(discoToggle.getAttribute('aria-pressed')).toBe('true');
    });

    it('the severity ring in the modal header filters the Explore rows by outcome', async () => {
        // act1 / act2 / act3 all simulate to max_rho < 0.95 → green
        // severity. A single click on the red toggle "solos" it
        // (deferred by one double-click window), leaving only
        // red-severity rows — so all three green rows drop out.
        render(<CombinedActionsModal {...defaultProps} />);
        fireEvent.click(getExploreTab());
        expect(screen.getByText('act1')).toBeInTheDocument();
        const redToggle = screen.getByTestId('sidebar-filter-category-red');
        fireEvent.click(redToggle);
        await waitFor(() => {
            expect(screen.queryByText('act1')).not.toBeInTheDocument();
        });
        expect(screen.queryByText('act2')).not.toBeInTheDocument();
        expect(screen.getByText(/No scored actions available/)).toBeInTheDocument();
    });

    it('groups actions by type in explore tab table including LS', async () => {
        const resultWithLS: AnalysisResult = {
            ...mockAnalysisResult,
            actions: {
                ...mockAnalysisResult.actions,
                'ls_test': { description_unitaire: 'LS Test', max_rho: 0.7, rho_before: [0.7], rho_after: [0.6], max_rho_line: 'L1', is_rho_reduction: true, action_topology: { loads_bus: { 'L1': -1 }, lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {} } },
            },
            action_scores: {
                ...mockAnalysisResult.action_scores,
                'load_shedding': { scores: { 'ls_test': 5 } }
            }
        };
        render(<CombinedActionsModal {...defaultProps} analysisResult={resultWithLS as AnalysisResult} />);
        fireEvent.click(getExploreTab());

        // The explore-tab table groups rows under per-type headers.
        expect(screen.getAllByText('DISCO').length).toBeGreaterThan(0);
        expect(screen.getAllByText('LOAD SHEDDING').length).toBeGreaterThan(0);
        expect(screen.getByText('ls_test')).toBeInTheDocument();
    });

    describe('the estimate of the selected actions', () => {
        const unestimated: AnalysisResult = { ...mockAnalysisResult, combined_actions: {} };

        it('comes with the selection, with no other gesture', async () => {
            render(<CombinedActionsModal {...defaultProps} analysisResult={unestimated} />);
            select('act2', 'act1');
            expect(screen.getByTestId('combination-estimating')).toBeInTheDocument();
            expect(await screen.findByText('66.0%')).toBeInTheDocument();
            expect(card()).toHaveTextContent('Estimated Effect (2 actions)');
            expect(card()).toHaveTextContent('Line: L_FLY');
            expect(api.computeSuperposition).toHaveBeenCalledTimes(1);
            // Each action as its card has it.
            expect(api.computeSuperposition).toHaveBeenCalledWith(['act1', 'act2'], ['L_FAULTY'], { act1: topology(), act2: topology() });
            // Estimating simulates nothing: that is left to the operator.
            expect(api.simulateManualAction).not.toHaveBeenCalled();
        });

        it('is of the three actions together when three are selected, and of nothing less', async () => {
            render(<CombinedActionsModal {...defaultProps} analysisResult={unestimated} />);
            select('act1', 'act2', 'act3');
            expect(screen.getByText('Selected Actions (3)')).toBeInTheDocument();
            expect(await screen.findByText('66.0%')).toBeInTheDocument();
            expect(card()).toHaveTextContent('Estimated Effect (3 actions)');
            expect(vi.mocked(api.computeSuperposition).mock.calls.map(([ids]) => ids)).toEqual([['act1', 'act2', 'act3']]);
            for (const id of ['act1', 'act2', 'act3']) expect(screen.getByTestId(`chip-${id}`)).toHaveTextContent('β 1.00');
        });

        it('sets no limit to the number of actions', () => {
            const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
            render(<CombinedActionsModal {...defaultProps} analysisResult={{
                ...unestimated, action_scores: { disco: { scores: Object.fromEntries(ids.map((id, i) => [id, i])) } },
            }} />);
            select(...ids);
            expect(screen.getByText('Selected Actions (6)')).toBeInTheDocument();
            expect(card()).toHaveTextContent('Estimated Effect (6 actions)');
        });

        it('is read at once for a pair the analysis estimated', () => {
            render(<CombinedActionsModal {...defaultProps} />);
            select('act1', 'act2');
            expect(within(card()).getByText('75.0%')).toBeInTheDocument();
            expect(api.computeSuperposition).not.toHaveBeenCalled();
        });

        it('reads by name why the actions cannot be estimated together', async () => {
            render(<CombinedActionsModal {...defaultProps} analysisResult={{
                ...unestimated, actions: {}, action_scores: { line_disconnection: { scores: { disco_L1: 10, disco_L2: 8 } } },
            }} displayName={id => ({ L1: 'MANDAL71WARAN', L2: 'ATTAQL61MANDA' }[id] ?? id)} />);
            vi.mocked(api.computeSuperposition).mockResolvedValue({
                action_ids: ['disco_L1', 'disco_L2'], error: "'disco_L1' and 'disco_L2' act on the same element: their effects do not add up.",
            });
            select('disco_L1', 'disco_L2');
            expect(await screen.findByTestId('estimate-refusal')).toHaveTextContent(
                'Not estimated. “Branch - MANDAL71WARAN” and “Branch - ATTAQL61MANDA” act on the same element');
            expect(screen.getByTestId('simulate-combined-button')).toBeEnabled();
        });

        it('asks for nothing on the other tab, nor once the window is closed', async () => {
            const { rerender } = render(<CombinedActionsModal {...defaultProps} analysisResult={unestimated} />);
            select('act1', 'act2');
            fireEvent.click(screen.getByTestId('tab-computed'));
            await new Promise(resolve => setTimeout(resolve, 300));
            expect(api.computeSuperposition).not.toHaveBeenCalled();
            fireEvent.click(getExploreTab());
            rerender(<CombinedActionsModal {...defaultProps} analysisResult={unestimated} isOpen={false} />);
            await new Promise(resolve => setTimeout(resolve, 300));
            expect(api.computeSuperposition).not.toHaveBeenCalled();
            // It reopens with nothing selected.
            rerender(<CombinedActionsModal {...defaultProps} analysisResult={unestimated} />);
            fireEvent.click(getExploreTab());
            expect(screen.getByText('Selected Actions (0)')).toBeInTheDocument();
        });
    });

    it('performs simulation and shows feedback', async () => {
        vi.mocked(api.simulateManualAction).mockResolvedValueOnce(simulationOf('act1+act2'));
        render(<CombinedActionsModal {...defaultProps} />);
        select('act1', 'act2');
        fireEvent.click(screen.getByText('Simulate Combined'));

        await waitFor(() => {
            const feedback = screen.getByTestId('simulation-feedback');
            expect(within(feedback).getByText('73.0%')).toBeInTheDocument();
            expect(within(feedback).getByText(/Line: L3_SIM/)).toBeInTheDocument();
        });
    });

    it('simulates three actions together, by the id the backend knows them by', async () => {
        interactionLogger.clear();
        vi.mocked(api.simulateManualAction).mockResolvedValueOnce(simulationOf('act1+act2+act3'));
        const onSimulateCombined = vi.fn();
        render(<CombinedActionsModal {...defaultProps} onSimulateCombined={onSimulateCombined} />);
        select('act3', 'act1', 'act2');
        await screen.findByText('66.0%');
        fireEvent.click(screen.getByText('Simulate Combined'));
        expect(await screen.findByTestId('simulation-feedback')).toHaveTextContent('73.0%');

        const [id, contingency, content] = vi.mocked(api.simulateManualAction).mock.calls[0];
        expect(id).toBe('act1+act2+act3');
        expect(contingency).toEqual(['L_FAULTY']);
        expect(Object.keys(content ?? {})).toEqual(['act1', 'act2', 'act3']);
        // The card keeps the estimate it was simulated on, beside the result.
        const [combined, detail] = onSimulateCombined.mock.calls[0];
        expect(combined).toBe('act1+act2+act3');
        expect(detail).toMatchObject({ max_rho: 0.73, estimated_max_rho: 0.66, estimated_max_rho_line: 'L_FLY', is_estimated: false });
        const logged = interactionLogger.getLog().find(entry => entry.type === 'combine_pair_simulated');
        expect(logged?.details).toEqual({ combined_id: 'act1+act2+act3', action_ids: ['act1', 'act2', 'act3'], simulated_max_rho: 0.73 });
    });

    it('tells that a simulation failed, on either tab, until the next one', async () => {
        const onSimulateCombined = vi.fn();
        vi.mocked(api.simulateManualAction).mockRejectedValueOnce(new Error('Network Error'));
        render(<CombinedActionsModal {...defaultProps} onSimulateCombined={onSimulateCombined} />);
        fireEvent.click(screen.getByText('Simulate'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Simulation failed: Network Error');
        expect(onSimulateCombined).not.toHaveBeenCalled();
        vi.mocked(api.simulateManualAction).mockResolvedValueOnce(simulationOf('act1+act2'));
        fireEvent.click(screen.getByText('Simulate'));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(await screen.findByText('Re-Simulate')).toBeInTheDocument();
    });

    it('forgets the result of a combination once one of its actions is simulated again', async () => {
        const simulatedAgain: ActionDetail = { ...mockAnalysisResult.actions.act2, rho_after: [0.5], max_rho: 0.5 };
        vi.mocked(api.simulateManualAction).mockImplementation(async id => simulationOf(id));
        const { rerender } = render(<CombinedActionsModal {...defaultProps} />);
        select('act1', 'act2');
        fireEvent.click(screen.getByText('Simulate Combined'));
        expect(await screen.findByTestId('simulation-feedback')).toBeInTheDocument();
        // Another action simulated again changes nothing to it.
        rerender(<CombinedActionsModal {...defaultProps} simulatedActions={{ act3: { ...simulatedAgain } }} />);
        expect(screen.getByTestId('simulation-feedback')).toBeInTheDocument();
        rerender(<CombinedActionsModal {...defaultProps} simulatedActions={{ act2: simulatedAgain }} />);
        expect(screen.queryByTestId('simulation-feedback')).not.toBeInTheDocument();
        expect(screen.getByTestId('simulate-combined-button')).toBeEnabled();
    });

    describe('an action at another MW than when it was combined', () => {
        const LS = 'load_shedding_L1';
        const shedding = (mw: number, over: Partial<ActionDetail> = {}): ActionDetail => ({
            description_unitaire: 'Load shedding', rho_before: [1.1], rho_after: [0.9], max_rho: 0.9, max_rho_line: 'L1', is_rho_reduction: true,
            load_shedding_details: [{ load_name: 'L1', voltage_level_id: 'VL1', shedded_mw: mw }],
            action_topology: topology({ loads_p: { L1: 50 - mw } }), ...over,
        });
        const together = shedding(12, { max_rho: 0.61, rho_after: [0.61], load_shedding_details: undefined, estimated_max_rho: 0.62, estimated_max_rho_line: 'L1' });
        const at = (mw: number): AnalysisResult => ({
            ...mockAnalysisResult,
            combined_actions: {},
            actions: { ...mockAnalysisResult.actions, [LS]: shedding(mw), [`act1+${LS}`]: together },
            action_scores: { ...mockAnalysisResult.action_scores, load_shedding: { scores: { [LS]: 5 }, mw_start: { [LS]: 50 } } },
        });
        const row = () => screen.getByTestId(`pair-act1+${LS}-action1`).closest('tr')!;

        it('leaves nothing of the combination it was in, on either tab, but its row to simulate it again', () => {
            const { rerender } = render(<CombinedActionsModal {...defaultProps} analysisResult={at(12)} />);
            expect(row().cells[1]).toHaveTextContent('62.0%');
            expect(row().cells[3]).toHaveTextContent('61.0%');
            rerender(<CombinedActionsModal {...defaultProps} analysisResult={at(20)} />);
            expect(row()).not.toHaveTextContent('62.0%');
            expect(row()).not.toHaveTextContent('61.0%');
            expect(within(row()).getByRole('button', { name: 'Simulate' })).toBeEnabled();
            select('act1', LS);
            expect(screen.queryByTestId('simulation-feedback')).not.toBeInTheDocument();
            rerender(<CombinedActionsModal {...defaultProps} analysisResult={at(12)} />);
            expect(screen.getByTestId('simulation-feedback')).toHaveTextContent('61.0%');
        });

        it('is simulated with the others at the MW of its card', async () => {
            vi.mocked(api.simulateManualAction).mockResolvedValue(simulationOf(`act1+${LS}`));
            render(<CombinedActionsModal {...defaultProps} analysisResult={at(20)} />);
            fireEvent.click(within(row()).getByRole('button', { name: 'Simulate' }));
            await waitFor(() => expect(row().cells[3]).toHaveTextContent('73.0%'));
            expect(vi.mocked(api.simulateManualAction).mock.calls).toEqual([[
                `act1+${LS}`, ['L_FAULTY'], { act1: topology(), [LS]: topology({ loads_p: { L1: 30 } }) }, null, null,
            ]]);
        });

        describe('typed in its row', () => {
            beforeEach(() => { vi.useFakeTimers(); });
            afterEach(() => { vi.useRealTimers(); });
            const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
            const type = (mw: string) => fireEvent.change(screen.getByTestId(`explore-mw-${LS}`), { target: { value: mw } });
            /** The window in the feed's hands: an action simulated again gets its new card. */
            const Feed = (over: { onSimulateSingleAction?: typeof defaultProps.onSimulateSingleAction }) => {
                const [result, setResult] = React.useState(at(12));
                return (
                    <CombinedActionsModal
                        {...defaultProps}
                        analysisResult={result}
                        onSimulateSingleAction={(id: string, detail: ActionDetail, ...rest: unknown[]) => {
                            over.onSimulateSingleAction?.(id, detail, ...rest);
                            setResult(prev => ({ ...prev, actions: { ...prev.actions, [id]: detail } }));
                        }}
                    />
                );
            };
            beforeEach(() => {
                vi.mocked(api.simulateManualAction).mockImplementation(async (id, _contingency, _content, _lines, mw) => (
                    { ...shedding(mw ?? 0), action_id: id, lines_overloaded: ['L1'] }));
            });

            it('counts at once in the estimate, with no other gesture: the action is simulated with it first', async () => {
                const onSimulateSingleAction = vi.fn();
                render(<Feed onSimulateSingleAction={onSimulateSingleAction} />);
                select('act2', LS);
                await pass(SELECTION_REST_MS);
                expect(within(card()).getByText('66.0%')).toBeInTheDocument();
                expect(screen.getByTestId(`chip-${LS}`)).toHaveTextContent('β 1.00');

                type('20');
                // Nothing of the MW before stands meanwhile: estimate, coefficients, simulation.
                expect(screen.getByTestId('combination-estimating')).toBeInTheDocument();
                expect(screen.getByTestId(`chip-${LS}`)).not.toHaveTextContent('β');
                expect(screen.getByTestId('simulate-combined-button')).toBeDisabled();
                await pass(TYPING_REST_MS);
                expect(vi.mocked(api.simulateManualAction).mock.calls.map(([id, , , , mw]) => [id, mw])).toEqual([[LS, 20]]);
                // Its card follows, but is not brought on view.
                expect(onSimulateSingleAction).toHaveBeenCalledTimes(1);
                expect(onSimulateSingleAction).toHaveBeenCalledWith(LS, expect.objectContaining({ action_topology: topology({ loads_p: { L1: 30 } }) }), ['L1'], true);
                expect(screen.getByTestId(`explore-mw-${LS}`)).toHaveValue(20);

                vi.mocked(api.computeSuperposition).mockResolvedValue(estimateOf(['act2', LS], 0.58));
                await pass(SELECTION_REST_MS);
                expect(within(card()).getByText('58.0%')).toBeInTheDocument();
                expect(vi.mocked(api.computeSuperposition).mock.calls.map(([ids, , content]) => [ids, content?.[LS]])).toEqual([
                    [['act2', LS], topology({ loads_p: { L1: 38 } })],
                    [['act2', LS], topology({ loads_p: { L1: 30 } })],
                ]);
                expect(screen.getByTestId('simulate-combined-button')).toBeEnabled();
            });

            it('waits for the row\'s button when the action is not combined, and brings its card on view', async () => {
                const onSimulateSingleAction = vi.fn();
                render(<Feed onSimulateSingleAction={onSimulateSingleAction} />);
                select('act1', 'act2');
                type('20');
                await pass(2 * TYPING_REST_MS);
                expect(api.simulateManualAction).not.toHaveBeenCalled();
                fireEvent.click(within(screen.getByTestId(`explore-name-${LS}`).closest('tr')!).getByText('Re-run'));
                await pass(0);
                expect(vi.mocked(api.simulateManualAction).mock.calls.map(([id, , , , mw]) => [id, mw])).toEqual([[LS, 20]]);
                expect(onSimulateSingleAction.mock.calls[0][3]).toBe(false);
                expect(screen.getByTestId(`explore-mw-${LS}`)).toHaveValue(20);
            });

            it('goes back to the MW of the action when it cannot be simulated so, and tells why', async () => {
                vi.mocked(api.simulateManualAction).mockRejectedValue(new Error('No load flow'));
                render(<Feed />);
                select('act2', LS);
                await pass(SELECTION_REST_MS);
                type('20');
                await pass(TYPING_REST_MS);
                expect(screen.getByRole('alert')).toHaveTextContent('Simulation failed: No load flow');
                expect(screen.getByTestId(`explore-mw-${LS}`)).toHaveValue(12);
                expect(within(card()).getByText('66.0%')).toBeInTheDocument();
                await pass(2 * TYPING_REST_MS);
                expect(api.simulateManualAction).toHaveBeenCalledTimes(1);
            });

            it('is forgotten with the window', async () => {
                const { rerender } = render(<CombinedActionsModal {...defaultProps} analysisResult={at(12)} />);
                select('act2', LS);
                type('20');
                rerender(<CombinedActionsModal {...defaultProps} analysisResult={at(12)} isOpen={false} />);
                await pass(2 * TYPING_REST_MS);
                expect(api.simulateManualAction).not.toHaveBeenCalled();
                rerender(<CombinedActionsModal {...defaultProps} analysisResult={at(12)} />);
                fireEvent.click(getExploreTab());
                expect(screen.getByTestId(`explore-mw-${LS}`)).toHaveValue(12);
            });
        });
    });

    it('tells of each action the simulation of this window, else the one its card has, else that there is none', async () => {
        vi.mocked(api.simulateManualAction).mockResolvedValue(simulationOf('act1', { max_rho: 0.42 }));
        render(<CombinedActionsModal
            {...defaultProps}
            analysisResult={{ ...mockAnalysisResult, action_scores: { disco: { scores: { act1: 10, act2: 20, untested: 15 } } } }}
            // The operator's own version of a suggested action wins over it.
            simulatedActions={{ act2: { ...mockAnalysisResult.actions.act2, max_rho: 0.77 } }}
        />);
        fireEvent.click(getExploreTab());
        const row = (id: string) => screen.getByTestId(`explore-name-${id}`).closest('tr')!;
        expect(row('act1')).toHaveTextContent('80.0%');
        expect(row('act2')).toHaveTextContent('77.0%');
        expect(row('untested')).toHaveTextContent('Untested');
        fireEvent.click(within(row('act1')).getByText('Re-run'));
        await waitFor(() => expect(row('act1')).toHaveTextContent('42.0%'));
        expect(row('act2')).toHaveTextContent('77.0%');
    });

    it('sorts the computed combinations by estimated max loading, those not estimated last', () => {
        const analysisResult: AnalysisResult = {
            ...mockAnalysisResult,
            combined_actions: {
                'act1+act3': { action_ids: ['act1', 'act3'], error: "'act3' changes nothing on its own: nothing to combine." },
                'act2+act3': estimateOf(['act2', 'act3'], 0.9),
                ...mockAnalysisResult.combined_actions,
            },
        };
        render(<CombinedActionsModal {...defaultProps} analysisResult={analysisResult} />);
        const names = screen.getAllByTestId(/^pair-.*-action1$/).map(el => el.getAttribute('data-testid'));
        expect(names).toEqual(['pair-act1+act2-action1', 'pair-act2+act3-action1', 'pair-act1+act3-action1']);
        expect(screen.getByText('“act3” changes nothing on its own: nothing to combine.')).toBeInTheDocument();
    });

    it('keeps a combination under the action-type ring when any of its actions is of the type', () => {
        const analysisResult: AnalysisResult = {
            ...mockAnalysisResult,
            combined_actions: { 'act1+act2+ls1': estimateOf(['act1', 'act2', 'ls1']) },
            action_scores: { ...mockAnalysisResult.action_scores, load_shedding: { scores: { ls1: 5 } } },
        };
        render(<CombinedActionsModal {...defaultProps} analysisResult={analysisResult} />);
        for (const [type, shown] of [['ls', 1], ['disco', 1], ['pst', 0]] as const) {
            fireEvent.click(screen.getByTestId(`sidebar-filter-type-${type}`));
            expect(screen.queryAllByText('66.0%')).toHaveLength(shown);
        }
    });

    // ── MW Start column ────────────────────────────────────────────────────

    it('shows MW Start numeric value in explore tab for actions with mw_start', async () => {
        const resultWithMw: AnalysisResult = {
            ...mockAnalysisResult,
            action_scores: {
                'disco': {
                    scores: { 'act1': 10, 'act2': 20, 'act3': 15 },
                    mw_start: { 'act1': 142.5, 'act2': 88.0, 'act3': null }
                }
            }
        };
        render(<CombinedActionsModal {...defaultProps} analysisResult={resultWithMw} />);
        fireEvent.click(getExploreTab());

        expect(await screen.findByText('142.5')).toBeInTheDocument();
        expect(screen.getByText('88.0')).toBeInTheDocument();
    });

    it('shows N/A in explore tab for actions with null mw_start', async () => {
        const resultWithNullMw: AnalysisResult = {
            ...mockAnalysisResult,
            action_scores: {
                'line_reconnection': {
                    scores: { 'act1': 10, 'act2': 20, 'act3': 15 },
                    mw_start: { 'act1': null, 'act2': null, 'act3': null }
                }
            }
        };
        render(<CombinedActionsModal {...defaultProps} analysisResult={resultWithNullMw} />);
        fireEvent.click(getExploreTab());

        const naCells = await screen.findAllByText('N/A');
        expect(naCells.length).toBeGreaterThanOrEqual(1);
    });

    it('shows N/A when mw_start map is absent from action_scores', async () => {
        const resultNoMwStart: AnalysisResult = {
            ...mockAnalysisResult,
            action_scores: {
                'disco': {
                    scores: { 'act1': 10 }
                    // no mw_start field
                }
            }
        };
        render(<CombinedActionsModal {...defaultProps} analysisResult={resultNoMwStart} />);
        fireEvent.click(getExploreTab());

        expect(await screen.findByText('N/A')).toBeInTheDocument();
    });

    // The combination's card must stay readable after a successful
    // Simulate Combined call, whose result lands in the analysis'
    // `actions` and changes the props of the window.
    describe('the card of the selected actions, once simulated', () => {
        it('stays open and shows the feedback, the simulated combination being now among the actions', async () => {
            vi.mocked(api.simulateManualAction).mockResolvedValueOnce(simulationOf('act1+act2'));
            const { rerender } = render(<CombinedActionsModal {...defaultProps} />);
            select('act1', 'act2');
            fireEvent.click(screen.getByText('Simulate Combined'));
            expect(await screen.findByTestId('simulation-feedback')).toHaveTextContent('73.0%');

            const { max_rho, max_rho_line, rho_before, rho_after, is_rho_reduction, description_unitaire } = simulationOf('act1+act2');
            rerender(<CombinedActionsModal {...defaultProps} analysisResult={{
                ...mockAnalysisResult,
                actions: {
                    ...mockAnalysisResult.actions,
                    'act1+act2': { max_rho, max_rho_line, rho_before, rho_after, is_rho_reduction, description_unitaire },
                },
            }} />);
            expect(screen.getByTestId('simulation-feedback')).toHaveTextContent('73.0%');
            expect(within(card()).getByText('75.0%')).toBeInTheDocument();
        });

        it('follows the selection, and tells the result again once back to it', async () => {
            vi.mocked(api.simulateManualAction).mockResolvedValueOnce(simulationOf('act1+act2'));
            render(<CombinedActionsModal {...defaultProps} />);
            select('act1', 'act2');
            fireEvent.click(screen.getByText('Simulate Combined'));
            expect(await screen.findByTestId('simulation-feedback')).toBeInTheDocument();

            // Down to one action: nothing to combine, the card keeps its place.
            fireEvent.click(within(screen.getByTestId('chip-act2')).getByText('\u00D7'));
            expect(screen.queryByTestId('simulation-feedback')).not.toBeInTheDocument();
            expect(within(card()).getByTestId('combination-hint')).toBeInTheDocument();
            select('act3');
            expect(card()).toHaveTextContent('Estimated Effect (2 actions)');
            expect(screen.queryByTestId('simulation-feedback')).not.toBeInTheDocument();
            select('act3', 'act2');
            expect(screen.getByTestId('simulation-feedback')).toHaveTextContent('73.0%');
        });

        it('goes away with the Explore tab', () => {
            render(<CombinedActionsModal {...defaultProps} />);
            select('act1', 'act2');
            expect(card()).toBeInTheDocument();
            fireEvent.click(screen.getByTestId('tab-computed'));
            expect(screen.queryByTestId('comparison-card')).not.toBeInTheDocument();
        });

        it('does not take the simulation of a single action for that of the selected ones', async () => {
            vi.mocked(api.simulateManualAction).mockResolvedValueOnce(simulationOf('act1'));
            render(<CombinedActionsModal {...defaultProps} />);
            select('act1', 'act2');
            const scroll = within(screen.getByTestId('explore-pairs-scroll'));
            fireEvent.click(within(scroll.getByTestId('explore-name-act1').closest('tr')!).getByText('Re-run'));
            await waitFor(() => expect(scroll.getByTestId('explore-name-act1').closest('tr')).toHaveTextContent('73.0%'));
            expect(screen.queryByTestId('simulation-feedback')).not.toBeInTheDocument();
        });
    });

    // Modal layout: the dialog should use (almost) the full viewport
    // width so wide tables fit without a horizontal scrollbar at the
    // modal level. The body container must also suppress horizontal
    // overflow so any over-wide inner element scrolls within its own
    // sub-container instead of leaking out.
    describe('modal layout width', () => {
        it('is a table window — floating, not modal, no backdrop — its card filling the frame', () => {
            render(<CombinedActionsModal {...defaultProps} />);
            const frame = screen.getByTestId('combine-window');
            expect(frame).toHaveClass('floating-window');
            expect(frame.getAttribute('aria-modal')).toBe('false');
            const card = screen.getByTestId('combine-modal-card');
            expect(frame).toContainElement(card);
            expect(card.style.position).toBe('absolute');
            expect(screen.getByTestId('combine-titlebar')).toHaveTextContent('Combine Actions');
            expect(screen.getByTestId('combine-window-toggle')).toHaveTextContent('Own window');
        });

        it('renders nothing while closed', () => {
            render(<CombinedActionsModal {...defaultProps} isOpen={false} />);
            expect(screen.queryByTestId('combine-window')).not.toBeInTheDocument();
        });

        it('body prevents horizontal overflow from leaking to the modal', () => {
            render(<CombinedActionsModal {...defaultProps} />);
            const body = screen.getByTestId('combine-modal-body');
            // overflowX must be explicitly hidden so tables inside
            // cannot force the modal to grow a horizontal scrollbar.
            expect(body.style.overflowX).toBe('hidden');
            // Vertical scrolling remains enabled for long content.
            expect(body.style.overflowY).toBe('auto');
            // minWidth: 0 is required so this flex child can shrink
            // below its intrinsic content width instead of forcing
            // the parent flex container to overflow.
            expect(body.style.minWidth).toBe('0px');
        });

        it('outer modal card still hides its own overflow', () => {
            render(<CombinedActionsModal {...defaultProps} />);
            const card = screen.getByTestId('combine-modal-card');
            expect(card.style.overflow).toBe('hidden');
        });
    });

    // The Explore tab exposes editable MW inputs for injection
    // actions. When the user edits the target MW and clicks Simulate, the
    // value must reach api.simulateManualAction as the 5th argument.
    describe('targetMw threading through the Explore tab', () => {
        it('passes the edited injection target MW to api.simulateManualAction', async () => {
            const resultWithLS: AnalysisResult = {
                ...mockAnalysisResult,
                actions: {
                    ...mockAnalysisResult.actions,
                    'load_shedding_L1': {
                        description_unitaire: 'shed L1', max_rho: 0.6,
                        rho_before: [0.8], rho_after: [0.6], max_rho_line: 'L1',
                        is_rho_reduction: true,
                        load_shedding_details: [{ load_name: 'L1', voltage_level_id: 'VL1', shedded_mw: 5.0 }],
                    },
                },
                action_scores: {
                    'load_shedding': { scores: { 'load_shedding_L1': 5 }, mw_start: { 'load_shedding_L1': 22.0 } },
                },
            };
            const simRes = {
                action_id: 'load_shedding_L1',
                description_unitaire: 'shed L1',
                rho_before: [0.8],
                rho_after: [0.5],
                max_rho: 0.5,
                max_rho_line: 'L1',
                is_rho_reduction: true,
                non_convergence: null,
                lines_overloaded: [],
            } as unknown as SimulateResult;
            vi.mocked(api.simulateManualAction).mockResolvedValue(simRes);

            render(<CombinedActionsModal {...defaultProps} analysisResult={resultWithLS} />);
            fireEvent.click(getExploreTab());

            const input = screen.getByTestId('explore-mw-load_shedding_L1') as HTMLInputElement;
            fireEvent.change(input, { target: { value: '12' } });

            const row = screen.getByText('load_shedding_L1').closest('tr')!;
            fireEvent.click(within(row).getByText('Re-run'));

            await waitFor(() => {
                const calls = vi.mocked(api.simulateManualAction).mock.calls;
                expect(calls.length).toBe(1);
                expect(calls[0][0]).toBe('load_shedding_L1');
                expect(calls[0][4]).toBe(12);
            });
        });

        it('passes null (not undefined) when no targetMw is specified for a combination', async () => {
            const simRes = {
                action_id: 'act1+act2',
                description_unitaire: 'Combined',
                rho_before: [0.8],
                rho_after: [0.73],
                max_rho: 0.73,
                max_rho_line: 'L3',
                is_rho_reduction: true,
                non_convergence: null,
                lines_overloaded: [],
                is_estimated: false,
            } as unknown as SimulateResult;
            vi.mocked(api.simulateManualAction).mockResolvedValue(simRes);

            render(<CombinedActionsModal {...defaultProps} />);
            fireEvent.click(getExploreTab());
            fireEvent.click(screen.getByText('act1'));
            fireEvent.click(screen.getByText('act2'));

            const simButton = await screen.findByText('Simulate Combined');
            fireEvent.click(simButton);

            await waitFor(() => {
                const calls = vi.mocked(api.simulateManualAction).mock.calls;
                expect(calls.length).toBe(1);
                expect(calls[0][0]).toContain('+');
                expect(calls[0][4]).toBeNull();
            });
        });
    });

    // Bugs 6 & 7: simulations triggered from the modal must
    //   (1) land in the correct bucket (single → Suggested via
    //       onSimulateSingleAction; combination → Selected via
    //       onSimulateCombined), and
    //   (2) leave the modal open so the user can keep exploring /
    //       simulating additional rows without losing their place.
    describe('simulation dispatch & modal persistence (Bugs 6/7)', () => {
        const simResult = {
            action_id: 'act1',
            description_unitaire: 'Simulated Action 1',
            rho_before: [0.8],
            rho_after: [0.7],
            max_rho: 0.7,
            max_rho_line: 'L1',
            is_rho_reduction: true,
            non_convergence: null,
            lines_overloaded: ['LINE_A'],
        } as unknown as SimulateResult;

        it('routes the simulation of one action of the Explore tab through onSimulateSingleAction, not onSimulateCombined', async () => {
            const onSimulateSingleAction = vi.fn();
            const onSimulateCombined = vi.fn();
            const onClose = vi.fn();
            vi.spyOn(api, 'simulateManualAction').mockResolvedValue(simResult);

            render(
                <CombinedActionsModal
                    {...defaultProps}
                    onSimulateSingleAction={onSimulateSingleAction}
                    onSimulateCombined={onSimulateCombined}
                    onClose={onClose}
                />,
            );
            fireEvent.click(getExploreTab());

            // The mock analysisResult has pre-simulated rho_after values,
            // so the per-row button is labelled "Re-run" — click any of
            // them to trigger a single-action simulation.
            const simulateButtons = await screen.findAllByText('Re-run');
            fireEvent.click(simulateButtons[0]);

            await waitFor(() => {
                expect(onSimulateSingleAction).toHaveBeenCalledTimes(1);
            });
            // Single action must NOT be promoted to Selected via
            // onSimulateCombined...
            expect(onSimulateCombined).not.toHaveBeenCalled();
            // ...and the modal must stay open.
            expect(onClose).not.toHaveBeenCalled();
        });

        it('routes the simulation of a computed combination through onSimulateCombined and keeps the modal open', async () => {
            const onSimulateSingleAction = vi.fn();
            const onSimulateCombined = vi.fn();
            const onClose = vi.fn();
            vi.spyOn(api, 'simulateManualAction').mockResolvedValue({
                ...simResult,
                action_id: 'act1+act2',
            } as unknown as SimulateResult);

            render(
                <CombinedActionsModal
                    {...defaultProps}
                    onSimulateSingleAction={onSimulateSingleAction}
                    onSimulateCombined={onSimulateCombined}
                    onClose={onClose}
                />,
            );

            // The Computed Combinations tab is the default. Click the first
            // "Simulate" button available for an estimated row.
            const simulateButtons = await screen.findAllByText('Simulate');
            fireEvent.click(simulateButtons[0]);

            await waitFor(() => {
                expect(onSimulateCombined).toHaveBeenCalledTimes(1);
            });
            // A combination's id, containing '+', must NOT trigger the
            // single-action path.
            expect(onSimulateSingleAction).not.toHaveBeenCalled();
            // Crucially: the modal must remain open (Bug 7).
            expect(onClose).not.toHaveBeenCalled();
        });
    });

    describe('readable names', () => {
        const names: Record<string, string> = {
            'VL_way_1271288345-400': 'MANDARINS 400kV',
            'relation_5674501-400': 'MANDAL71WARAN',
            'L_way_98890904-400': 'Load — PIEROLA 400kV',
        };
        const displayName = (id: string) => names[id] ?? id;
        const topo = { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} };
        const disco = 'disco_relation_5674501-400';
        const coupling = 'open_coupler_VL_way_1271288345-400';
        const namedResult: AnalysisResult = {
            ...mockAnalysisResult,
            actions: {
                [disco]: { description_unitaire: "Ouverture de la ligne 'relation_5674501-400'", max_rho: 0.8, rho_before: [0.8], rho_after: [0.7], max_rho_line: 'relation_5674501-400', is_rho_reduction: true, action_topology: topo },
            },
            combined_actions: {
                [`${disco}+${coupling}`]: { ...mockAnalysisResult.combined_actions!['act1+act2'], action_ids: [disco, coupling], max_rho_line: 'relation_5674501-400' },
            },
            action_scores: {
                line_disconnection: { scores: { [disco]: 10 } },
                open_coupling: { scores: { [coupling]: 20 } },
            },
        };

        it('names the actions of both tabs', () => {
            render(<CombinedActionsModal {...defaultProps} analysisResult={namedResult} displayName={displayName} />);
            const pairId = `${disco}+${coupling}`;
            expect(screen.getByTestId(`pair-${pairId}-action1`)).toHaveTextContent('Branch - MANDAL71WARAN');
            expect(screen.getByTestId(`pair-${pairId}-action2`)).toHaveTextContent('Coupling - MANDARINS 400kV');
            fireEvent.click(getExploreTab());
            expect(screen.getByTestId(`explore-name-${disco}`)).toHaveTextContent('Branch - MANDAL71WARAN');
            expect(screen.getByTestId(`explore-name-${coupling}`)).toHaveTextContent('Coupling - MANDARINS 400kV');
        });

        it('reads a part simulated in the feed (not in the analysis) from its details', () => {
            const manual = 'fb2a0db8-20cf-4ef7-940d-22dc59de7d9a';
            const result: AnalysisResult = {
                ...namedResult,
                combined_actions: { [`${disco}+${manual}`]: { ...namedResult.combined_actions![`${disco}+${coupling}`], action_ids: [disco, manual] } },
            };
            const simulatedActions = {
                [manual]: {
                    description_unitaire: 'Effacement', max_rho: 0.9, rho_before: null, rho_after: null, max_rho_line: '', is_rho_reduction: true, action_topology: topo,
                    load_shedding_details: [{ load_name: 'L_way_98890904-400', voltage_level_id: null, shedded_mw: 27.5 }],
                },
            };
            render(<CombinedActionsModal {...defaultProps} analysisResult={result} simulatedActions={simulatedActions} displayName={displayName} />);
            expect(screen.getByTestId(`pair-${disco}+${manual}-action2`)).toHaveTextContent('Load - PIEROLA 400kV');
        });

        it('still simulates actions picked by name with their ids', async () => {
            vi.mocked(api.simulateManualAction).mockResolvedValueOnce({
                action_id: `${coupling}+${disco}`, max_rho: 0.7, max_rho_line: 'relation_5674501-400', is_rho_reduction: true,
                description_unitaire: 'Combined', rho_before: [0.8], rho_after: [0.7], non_convergence: null, lines_overloaded: [],
            } as SimulateResult);
            render(<CombinedActionsModal {...defaultProps} analysisResult={namedResult} displayName={displayName} />);
            fireEvent.click(getExploreTab());
            fireEvent.click(screen.getByTestId(`explore-name-${disco}`));
            fireEvent.click(screen.getByTestId(`explore-name-${coupling}`));
            fireEvent.click(await screen.findByText('Simulate Combined'));
            await waitFor(() => expect(api.simulateManualAction).toHaveBeenCalled());
            expect(vi.mocked(api.simulateManualAction).mock.calls[0][0]).toBe(`${disco}+${coupling}`);
            const feedback = await screen.findByTestId('simulation-feedback');
            expect(within(feedback).getByText('Line: MANDAL71WARAN')).toHaveAttribute('title', 'relation_5674501-400');
        });
    });
});

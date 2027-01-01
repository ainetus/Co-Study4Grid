// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useState, type ComponentProps } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import ExplorePairsTab from './ExplorePairsTab';
import type { ActionDetail, AnalysisResult, CombinedAction } from '../types';
import { simulationIn, type SimulationFeedback } from '../utils/combinations';

describe('ExplorePairsTab', () => {
    const scoredActionsList = [
        { actionId: 'act1', score: 10, type: 'disco', mwStart: null },
        { actionId: 'act2', score: 20, type: 'reco', mwStart: 50.0 },
        { actionId: 'act3', score: 15, type: 'disco', mwStart: null },
    ];

    const mockAnalysisResult: AnalysisResult = {
        actions: {
            act1: { description_unitaire: 'D1', max_rho: 0.8, rho_before: [0.8], rho_after: [0.7], max_rho_line: 'L1', is_rho_reduction: true, action_topology: { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} } },
            act2: { description_unitaire: 'R1', max_rho: 0.9, rho_before: [0.9], rho_after: [0.8], max_rho_line: 'L2', is_rho_reduction: true, action_topology: { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} } },
        },
        lines_overloaded: [],
        message: 'done',
        dc_fallback: false,
        pdf_path: null,
        pdf_url: null,
    };

    const defaultProps = {
        scoredActionsList,
        selectedIds: new Set<string>(),
        onToggle: vi.fn(),
        onClearSelection: vi.fn(),
        estimate: null as CombinedAction | null,
        analysisResult: mockAnalysisResult,
        simulating: false,
        monitoringFactor: 0.95,
        onSimulateSingle: vi.fn(),
    };

    /** The tab in the window's hands: it keeps what is typed in the rows, and tells the simulations. */
    const Tab = (over: Partial<ComponentProps<typeof ExplorePairsTab>>) => {
        const [typed, setTyped] = useState<Record<string, string>>({});
        const props = { ...defaultProps, ...over };
        return (
            <ExplorePairsTab
                simulationOf={id => simulationIn(props.analysisResult?.actions?.[id])}
                typed={typed}
                onTypeMw={(id, text) => setTyped(prev => ({ ...prev, [id]: text }))}
                {...props}
            />
        );
    };

    it('lets its list fill the window\'s height, with no fixed cap', () => {
        render(<Tab />);
        const scroll = screen.getByTestId('explore-pairs-scroll');
        expect(scroll.style.maxHeight).toBe('');
        expect(scroll.style.flexGrow).toBe('1');
    });

    it('counts the selected actions, with no limit to their number', () => {
        const { rerender } = render(<Tab />);
        expect(screen.getByText('Selected Actions (0)')).toBeInTheDocument();
        rerender(<Tab selectedIds={new Set(['act1', 'act2', 'act3'])} />);
        expect(screen.getByText('Selected Actions (3)')).toBeInTheDocument();
        for (const id of ['act1', 'act2', 'act3']) expect(screen.getByTestId(`chip-${id}`)).toBeInTheDocument();
    });

    it('renders placeholder text when no actions selected', () => {
        render(<Tab />);
        expect(screen.getByText(/Click rows in the table below to select/)).toBeInTheDocument();
    });

    it('tells on each chip the coefficient of its action, whatever the order they were selected in', () => {
        const estimate: CombinedAction = { action_ids: ['act1', 'act2', 'act3'], betas: [1.04, 0.87, 1], max_rho: 0.72, max_rho_line: 'L3' };
        const selectedIds = new Set(['act3', 'act1', 'act2']);
        const { rerender } = render(<Tab selectedIds={selectedIds} />);
        expect(screen.queryByText(/^β/)).not.toBeInTheDocument();
        rerender(<Tab selectedIds={selectedIds} estimate={estimate} />);
        expect(screen.getByTestId('chip-act1')).toHaveTextContent('β 1.04');
        expect(screen.getByTestId('chip-act2')).toHaveTextContent('β 0.87');
        expect(screen.getByTestId('chip-act3')).toHaveTextContent('β 1.00');
    });

    it('takes an action out from its chip', () => {
        const onToggle = vi.fn();
        render(<Tab selectedIds={new Set(['act1', 'act2'])} onToggle={onToggle} />);
        fireEvent.click(within(screen.getByTestId('chip-act2')).getByText('\u00D7'));
        expect(onToggle.mock.calls).toEqual([['act2']]);
    });

    it('renders action rows from scored actions list', () => {
        render(<Tab />);
        expect(screen.getByText('act1')).toBeInTheDocument();
        expect(screen.getByText('act2')).toBeInTheDocument();
        expect(screen.getByText('act3')).toBeInTheDocument();
    });

    it('calls onToggle when an action row is clicked', () => {
        const onToggle = vi.fn();
        render(<Tab onToggle={onToggle} />);
        fireEvent.click(screen.getByText('act1'));
        expect(onToggle).toHaveBeenCalledWith('act1');
    });

    it('asks for nothing but the selection: no button estimates it', () => {
        render(<Tab selectedIds={new Set(['act1', 'act2'])} />);
        expect(screen.queryByRole('button', { name: /estimat/i })).not.toBeInTheDocument();
    });

    describe('the simulation of each action', () => {
        const maxLoading = (id: string) => screen.getByText(id).closest('tr')!.cells[4];

        const simulations = (known: Record<string, SimulationFeedback>) => (id: string) => known[id] ?? null;

        it('tells its max loading, or that there is none', () => {
            render(<Tab simulationOf={simulations({
                act1: { max_rho: 0.8, max_rho_line: 'L1', is_rho_reduction: true },
                act2: { max_rho: 1.02, max_rho_line: 'L2', is_rho_reduction: true },
            })} />);
            expect(maxLoading('act1')).toHaveTextContent('80.0%');
            expect(maxLoading('act2')).toHaveTextContent('102.0%');
            expect(maxLoading('act3')).toHaveTextContent('Untested');
            expect(screen.getByText('act3').closest('tr')).toHaveTextContent('Simulate');
        });

        it('says a load flow that diverged, which gives a loading of 0, and why', () => {
            render(<Tab simulationOf={simulations({
                act2: { max_rho: 0, max_rho_line: 'N/A', is_rho_reduction: false, non_convergence: 'MAX_ITERATION_REACHED' },
            })} />);
            expect(maxLoading('act2')).toHaveTextContent('divergent');
            expect(within(maxLoading('act2')).getByTitle('MAX_ITERATION_REACHED')).toBeInTheDocument();
            expect(screen.getByText('act2').closest('tr')).toHaveTextContent('Re-run');
        });
    });

    // The action-type / severity filtering moved OUT of this tab — it
    // is now driven by the shared ActionFilterRings in the Combine-modal
    // header, which hands ExplorePairsTab an already-filtered
    // `scoredActionsList`. The tab itself only renders what it is given.
    it('renders exactly the rows it is handed (no in-tab filtering)', () => {
        render(<Tab scoredActionsList={[scoredActionsList[0]]} />);
        expect(screen.getByText('act1')).toBeInTheDocument();
        expect(screen.queryByText('act2')).not.toBeInTheDocument();
        expect(screen.queryByText('act3')).not.toBeInTheDocument();
    });

    it('calls onClearSelection when Clear All is clicked', () => {
        const onClearSelection = vi.fn();
        render(<Tab selectedIds={new Set(['act1'])} onClearSelection={onClearSelection} />);
        fireEvent.click(screen.getByText('Clear All'));
        expect(onClearSelection).toHaveBeenCalled();
    });

    it('shows MW Start values in action rows', () => {
        render(<Tab />);
        expect(screen.getByText('50.0')).toBeInTheDocument();
    });

    it('shows N/A for null MW Start values', () => {
        render(<Tab />);
        expect(screen.getAllByText('N/A').length).toBeGreaterThan(0);
    });

    it('shows the empty state when handed an empty scored-actions list', () => {
        render(<Tab scoredActionsList={[]} />);
        expect(screen.getByText(/No scored actions available/)).toBeInTheDocument();
    });

    it('renders every row it is handed', () => {
        render(<Tab />);
        expect(screen.getByText('act1')).toBeInTheDocument();
        expect(screen.getByText('act2')).toBeInTheDocument();
        expect(screen.getByText('act3')).toBeInTheDocument();
    });

    // Injection actions (load shedding / curtailment / redispatch) expose an
    // editable MW setpoint per row so the operator can tune the target shed
    // amount or the signed redispatch delta before simulating — parity with
    // the manual-selection table and the action card.
    describe('editable injection setpoint', () => {
        const injectionList = [
            { actionId: 'load_shedding_L1', score: 22, type: 'load_shedding', mwStart: 22.0 },
            { actionId: 'redispatch_G1', score: 1.0, type: 'redispatch', mwStart: 14.3 },
        ];
        const injectionAnalysis: AnalysisResult = {
            actions: {
                redispatch_G1: {
                    description_unitaire: 'redispatch G1', max_rho: 0.9, rho_before: [0.9], rho_after: [0.8],
                    max_rho_line: 'L1', is_rho_reduction: true,
                    redispatch_details: [{ gen_name: 'G1', voltage_level_id: 'VL1', delta_mw: 10.0, target_mw: 24.3, direction: 'up', current_mw: 14.3, max_raise_mw: 30.0, max_lower_mw: 14.3 }],
                },
            },
            lines_overloaded: [], message: 'done', dc_fallback: false, pdf_path: null, pdf_url: null,
        };

        it('renders an editable input for load-shedding and redispatch rows', () => {
            render(<Tab scoredActionsList={injectionList} analysisResult={injectionAnalysis} />);
            expect(screen.getByTestId('explore-mw-load_shedding_L1')).toBeInTheDocument();
            expect(screen.getByTestId('explore-mw-redispatch_G1')).toBeInTheDocument();
        });

        it('defaults the redispatch input to the simulated delta_mw', () => {
            render(<Tab scoredActionsList={injectionList} analysisResult={injectionAnalysis} />);
            const input = screen.getByTestId('explore-mw-redispatch_G1') as HTMLInputElement;
            expect(input.value).toBe('10.0');
        });

        it('does not render an editable input for non-injection (disco/reco) rows', () => {
            render(<Tab />);
            expect(screen.queryByTestId('explore-mw-act1')).not.toBeInTheDocument();
            expect(screen.queryByTestId('explore-mw-act2')).not.toBeInTheDocument();
        });

        it('passes the edited target MW to onSimulateSingle when the row button is clicked', () => {
            const onSimulateSingle = vi.fn();
            render(<Tab scoredActionsList={injectionList} analysisResult={injectionAnalysis} onSimulateSingle={onSimulateSingle} />);
            fireEvent.change(screen.getByTestId('explore-mw-load_shedding_L1'), { target: { value: '12' } });
            // The LS action is untested → button reads "Simulate".
            const row = screen.getByText('load_shedding_L1').closest('tr')!;
            fireEvent.click(within(row).getByText('Simulate'));
            expect(onSimulateSingle).toHaveBeenCalledWith('load_shedding_L1', 12);
        });

        it('passes undefined target MW for a non-injection row (recommender default)', () => {
            const onSimulateSingle = vi.fn();
            render(<Tab onSimulateSingle={onSimulateSingle} />);
            // act1 (disco) is pre-simulated in the mock → button reads "Re-run".
            const row = screen.getByText('act1').closest('tr')!;
            fireEvent.click(within(row).getByText('Re-run'));
            expect(onSimulateSingle).toHaveBeenCalledWith('act1', undefined);
        });

        it('renders an editable input for curtailment rows and defaults to curtailed_mw', () => {
            const curtailList = [
                { actionId: 'curtail_G1', score: 3.0, type: 'renewable_curtailment', mwStart: 18.0 },
            ];
            const curtailAnalysis: AnalysisResult = {
                actions: {
                    curtail_G1: {
                        description_unitaire: 'curtail G1', max_rho: 0.7, rho_before: [0.8], rho_after: [0.7],
                        max_rho_line: 'L1', is_rho_reduction: true,
                        curtailment_details: [{ gen_name: 'G1', voltage_level_id: 'VL2', curtailed_mw: 8.5 }],
                    },
                },
                lines_overloaded: [], message: 'done', dc_fallback: false, pdf_path: null, pdf_url: null,
            };
            render(<Tab scoredActionsList={curtailList} analysisResult={curtailAnalysis} />);
            const input = screen.getByTestId('explore-mw-curtail_G1') as HTMLInputElement;
            expect(input.value).toBe('8.5');
        });

        it('passes the edited curtailment target MW to onSimulateSingle', () => {
            const onSimulateSingle = vi.fn();
            const curtailList = [
                { actionId: 'curtail_G1', score: 3.0, type: 'renewable_curtailment', mwStart: 18.0 },
            ];
            const curtailAnalysis: AnalysisResult = {
                actions: {},
                lines_overloaded: [], message: 'done', dc_fallback: false, pdf_path: null, pdf_url: null,
            };
            render(<Tab scoredActionsList={curtailList} analysisResult={curtailAnalysis} onSimulateSingle={onSimulateSingle} />);
            fireEvent.change(screen.getByTestId('explore-mw-curtail_G1'), { target: { value: '5.5' } });
            const row = screen.getByText('curtail_G1').closest('tr')!;
            fireEvent.click(within(row).getByText('Simulate'));
            expect(onSimulateSingle).toHaveBeenCalledWith('curtail_G1', 5.5);
        });

        it('reads the MW the operator has the action at, not the one it was suggested with, and runs it again at that very MW', () => {
            const suggested = injectionAnalysis.actions.redispatch_G1;
            const operators: ActionDetail = {
                ...suggested, redispatch_details: suggested.redispatch_details!.map(row => ({ ...row, delta_mw: 4.25 })),
            };
            const onSimulateSingle = vi.fn();
            render(<Tab scoredActionsList={injectionList} analysisResult={injectionAnalysis}
                actionDetails={{ redispatch_G1: operators }} onSimulateSingle={onSimulateSingle} />);
            // The field rounds it: sent as read, the action would move by 0.05 MW.
            expect(screen.getByTestId('explore-mw-redispatch_G1')).toHaveValue(4.3);
            fireEvent.click(within(screen.getByText('redispatch_G1').closest('tr')!).getByText('Re-run'));
            expect(onSimulateSingle).toHaveBeenCalledWith('redispatch_G1', undefined);
        });

        it('sends no MW when the field is blank, or holds none that can be: the action as it is', () => {
            const onSimulateSingle = vi.fn();
            render(<Tab scoredActionsList={injectionList} analysisResult={injectionAnalysis} onSimulateSingle={onSimulateSingle} />);
            const simulate = (id: string) => fireEvent.click(within(screen.getByText(id).closest('tr')!).getByRole('button', { name: /Simulate|Re-run/ }));
            fireEvent.change(screen.getByTestId('explore-mw-redispatch_G1'), { target: { value: '' } });
            simulate('redispatch_G1');
            fireEvent.change(screen.getByTestId('explore-mw-load_shedding_L1'), { target: { value: '-3' } });
            simulate('load_shedding_L1');
            expect(onSimulateSingle.mock.calls).toEqual([['redispatch_G1', undefined], ['load_shedding_L1', undefined]]);
        });

        it('has none for a combination: its MW are those of its actions', () => {
            render(<Tab scoredActionsList={[{ actionId: 'load_shedding_L1+redispatch_G1', score: 1, type: 'redispatch', mwStart: null }]} />);
            expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
        });

        it('leaves the LS input empty when no simulation result exists yet', () => {
            const lsList = [
                { actionId: 'load_shedding_L1', score: 22, type: 'load_shedding', mwStart: 22.0 },
            ];
            const emptyAnalysis: AnalysisResult = {
                actions: {},
                lines_overloaded: [], message: 'done', dc_fallback: false, pdf_path: null, pdf_url: null,
            };
            render(<Tab scoredActionsList={lsList} analysisResult={emptyAnalysis} />);
            const input = screen.getByTestId('explore-mw-load_shedding_L1') as HTMLInputElement;
            expect(input.value).toBe('');
        });
    });

    describe('readable names', () => {
        const names: Record<string, string> = {
            'VL_way_1271288345-400': 'MANDARINS 400kV',
            'L_way_1271288345-400': 'Load — MANDARINS 400kV',
            'relation_5674501-400': 'MANDAL71WARAN',
        };
        const displayName = (id: string) => names[id] ?? id;
        const named = [
            { actionId: 'open_coupler_VL_way_1271288345-400', score: 1038.25, type: 'open_coupling', mwStart: 1864.5 },
            { actionId: 'load_shedding_L_way_1271288345-400', score: 0.51, type: 'load_shedding', mwStart: 107.4 },
        ];

        it('names each row by what it acts on, its id on hover, and still toggles and simulates it by its id', () => {
            const onToggle = vi.fn();
            const onSimulateSingle = vi.fn();
            render(<Tab scoredActionsList={named} displayName={displayName}
                onToggle={onToggle} onSimulateSingle={onSimulateSingle} />);
            const coupling = screen.getByTestId('explore-name-open_coupler_VL_way_1271288345-400');
            expect(coupling).toHaveTextContent('Coupling - MANDARINS 400kV');
            expect(coupling).toHaveAttribute('title', 'open_coupler_VL_way_1271288345-400');
            expect(screen.getByTestId('explore-name-load_shedding_L_way_1271288345-400')).toHaveTextContent('Load - MANDARINS 400kV');
            fireEvent.click(coupling);
            expect(onToggle).toHaveBeenCalledWith('open_coupler_VL_way_1271288345-400');
            const row = coupling.closest('tr')!;
            fireEvent.click(within(row).getByText('Simulate'));
            expect(onSimulateSingle).toHaveBeenCalledWith('open_coupler_VL_way_1271288345-400', undefined);
        });

        it('names the selected chips, their ids on hover', () => {
            render(<Tab scoredActionsList={named} displayName={displayName}
                selectedIds={new Set(['open_coupler_VL_way_1271288345-400'])} />);
            const chip = screen.getByTestId('chip-open_coupler_VL_way_1271288345-400');
            expect(chip).toHaveTextContent('Coupling - MANDARINS 400kV');
            expect(within(chip).getByTitle('open_coupler_VL_way_1271288345-400')).toBeInTheDocument();
            // The chip's own ✕ sits beside the name: no copy button there.
            expect(within(chip).queryByRole('button')).not.toBeInTheDocument();
        });
    });
});

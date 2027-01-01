// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import ComputedPairsTable, { type ComputedPairEntry } from './ComputedPairsTable';
import type { ActionDetail } from '../types';

describe('ComputedPairsTable', () => {
    const basePair: ComputedPairEntry = {
        id: 'act1+act2',
        actionIds: ['act1', 'act2'],
        betas: [1.0, 0.9],
        estimated_max_rho: 0.75,
        estimated_max_rho_line: 'L3',
        simulation: null,
    };

    const defaultProps = {
        computedPairsList: [basePair],
        monitoringFactor: 0.95,
        simulating: false,
        onSimulate: vi.fn(),
    };

    it('fills the window\'s height, with no fixed cap', () => {
        render(<ComputedPairsTable {...defaultProps} />);
        const scroll = screen.getByTestId('computed-pairs-scroll');
        expect(scroll.style.maxHeight).toBe('');
        expect(scroll.style.flexGrow).toBe('1');
    });

    it('renders table headers', () => {
        render(<ComputedPairsTable {...defaultProps} />);
        expect(screen.getAllByRole('columnheader').map(th => th.textContent)).toEqual([
            'Actions Betas', 'Max Loading (Est.)', 'Line (Est.)', 'Simulated Max Rho', 'Simulated Line', 'Action',
        ]);
    });

    it('renders a pair row with action names and estimated max rho', () => {
        render(<ComputedPairsTable {...defaultProps} />);
        expect(screen.getByText('act1')).toBeInTheDocument();
        expect(screen.getByText('act2')).toBeInTheDocument();
        expect(screen.getByText('75.0%')).toBeInTheDocument();
    });

    /** What reads on each line of a combination's first cell. */
    const linesOf = (row: HTMLTableRowElement) => Array.from(row.cells[0].children, line => line.textContent);

    it('sets an action per line, its coefficient at the end of it', () => {
        render(<ComputedPairsTable {...defaultProps} />);
        expect(linesOf(screen.getByText('act1').closest('tr')!)).toEqual(['act1+ 1.00', 'act2 0.90']);
        // Whole, however long the name: the cells of this table break anywhere.
        expect(screen.getByText('0.90').style).toMatchObject({ flexShrink: '0', whiteSpace: 'nowrap' });
    });

    it('shows "Not simulated" when pair is not simulated', () => {
        render(<ComputedPairsTable {...defaultProps} />);
        expect(screen.getByText('Not simulated')).toBeInTheDocument();
    });

    it('shows Simulate button for unsimulated pairs', () => {
        render(<ComputedPairsTable {...defaultProps} />);
        expect(screen.getByText('Simulate')).toBeInTheDocument();
    });

    it('calls onSimulate when Simulate button is clicked', () => {
        const onSimulate = vi.fn();
        render(<ComputedPairsTable {...defaultProps} onSimulate={onSimulate} />);
        fireEvent.click(screen.getByText('Simulate'));
        expect(onSimulate).toHaveBeenCalledWith('act1+act2');
    });

    it('shows Re-Simulate button for already simulated pairs', () => {
        const simulatedPair: ComputedPairEntry = {
            ...basePair,
            simulation: { max_rho: 0.72, max_rho_line: 'L3', is_rho_reduction: true },
        };
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[simulatedPair]} />);
        expect(screen.getByText('Re-Simulate')).toBeInTheDocument();
        expect(screen.getByText('72.0%')).toBeInTheDocument();
    });

    it('shows empty state when no pairs exist', () => {
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[]} />);
        expect(screen.getByText(/No computed combinations found/)).toBeInTheDocument();
        expect(screen.getByText('Explore Combinations')).toBeInTheDocument();
    });

    it('colors estimated rho green when below monitoring factor', () => {
        const greenPair: ComputedPairEntry = { ...basePair, estimated_max_rho: 0.80 };
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[greenPair]} />);
        const badge = screen.getByText('80.0%');
        expect(badge).toBeInTheDocument();
    });

    it('colors estimated rho red when above monitoring factor', () => {
        const redPair: ComputedPairEntry = { ...basePair, estimated_max_rho: 1.05 };
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[redPair]} />);
        const badge = screen.getByText('105.0%');
        expect(badge).toBeInTheDocument();
    });

    it('reads a combination of three actions in one cell, in the order of its betas', () => {
        const three: ComputedPairEntry = {
            ...basePair, id: 'act1+act2+act3', actionIds: ['act1', 'act2', 'act3'], betas: [1.0, 0.9, 1.12],
        };
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[three]} />);
        expect(linesOf(screen.getByText('act1').closest('tr')!)).toEqual(['act1+ 1.00', 'act2+ 0.90', 'act3 1.12']);
        expect(screen.getByTestId('pair-act1+act2+act3-action3')).toHaveTextContent('act3');
    });

    it('tells why a combination is not estimated, and still simulates it', () => {
        const onSimulate = vi.fn();
        const refused: ComputedPairEntry = {
            id: 'act1+act2', actionIds: ['act1', 'act2'], simulation: null,
            refusal: '“act1” and “act2” act on the same element: their effects do not add up.',
        };
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[refused]} onSimulate={onSimulate} />);
        const row = screen.getByText('act1').closest('tr')!;
        expect(linesOf(row)).toEqual(['act1+ -', 'act2 -']);
        expect(row.cells[1]).toHaveTextContent('—');
        expect(row.cells[2]).toHaveTextContent('act on the same element');
        // On one line, the sentence would take the width of the names.
        expect(screen.getByText(/act on the same element/).style).toMatchObject({ width: '120px', minWidth: '100%' });
        fireEvent.click(screen.getByText('Simulate'));
        expect(onSimulate).toHaveBeenCalledWith('act1+act2');
    });

    it('fades an estimate being asked again, and says why', () => {
        const { rerender } = render(<ComputedPairsTable {...defaultProps} />);
        const cell = () => screen.getByText('75.0%').closest('td')!;
        expect(cell().style.opacity).toBe('');
        expect(cell()).not.toHaveAttribute('title');
        rerender(<ComputedPairsTable {...defaultProps} computedPairsList={[{ ...basePair, outdated: true }]} />);
        expect(cell().style.opacity).toBe('0.5');
        expect(cell()).toHaveAttribute('title', expect.stringContaining('estimated again'));
    });

    it('says a load flow that diverged, which gives a loading of 0, and why', () => {
        const diverged: ComputedPairEntry = {
            ...basePair,
            simulation: { max_rho: 0, max_rho_line: '', is_rho_reduction: false, non_convergence: 'MAX_ITERATION_REACHED' },
        };
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[diverged]} />);
        expect(screen.getByText('divergent')).toHaveAttribute('title', 'MAX_ITERATION_REACHED');
        expect(screen.queryByText('0.0%')).not.toBeInTheDocument();
        expect(screen.getByText('Re-Simulate')).toBeInTheDocument();
    });

    it('disables Simulate button when simulating', () => {
        render(<ComputedPairsTable {...defaultProps} simulating={true} />);
        const button = screen.getByText('⌛');
        expect(button).toBeDisabled();
    });

    it('shows "—" for pair with null estimated_max_rho', () => {
        const noPair: ComputedPairEntry = { ...basePair, estimated_max_rho: null };
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[noPair]} />);
        expect(screen.getByText('—')).toBeInTheDocument();
    });

    it('shows a "target: X% on LINE" subtitle when the target overload differs from the estimated max line', () => {
        const focusedPair: ComputedPairEntry = {
            ...basePair,
            estimated_max_rho: 0.82,
            estimated_max_rho_line: 'LOUHAL31PYMON',
            target_max_rho: 0.20,
            target_max_rho_line: 'BEON L31CPVAN',
        };
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[focusedPair]} />);
        expect(screen.getByText(/target:.*20\.0%.*BEON L31CPVAN/)).toBeInTheDocument();
    });

    it('does not render target subtitle when target line equals estimated line', () => {
        const matchingPair: ComputedPairEntry = {
            ...basePair,
            estimated_max_rho: 0.82,
            estimated_max_rho_line: 'L3',
            target_max_rho: 0.82,
            target_max_rho_line: 'L3',
        };
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[matchingPair]} />);
        expect(screen.queryByText(/target:/)).not.toBeInTheDocument();
    });

    it('shows islanding icon for simulated islanded pair', () => {
        const islandedPair: ComputedPairEntry = {
            ...basePair,
            simulation: { max_rho: 0.70, max_rho_line: 'L1', is_rho_reduction: true, is_islanded: true },
        };
        render(<ComputedPairsTable {...defaultProps} computedPairsList={[islandedPair]} />);
        expect(screen.getByTitle('Islanding detected')).toBeInTheDocument();
    });

    describe('readable names', () => {
        const names: Record<string, string> = {
            'VL_way_1271288345-400': 'MANDARINS 400kV',
            'G_way_85203486-400': 'WARANDE 400kV Solar',
            'relation_5674501-400': 'MANDAL71WARAN',
            'relation_6000-400': 'P.ORGL61RQROU',
        };
        const displayName = (id: string) => names[id] ?? id;
        const pair: ComputedPairEntry = {
            ...basePair,
            id: 'curtail_G_way_85203486-400+open_coupler_VL_way_1271288345-400',
            actionIds: ['open_coupler_VL_way_1271288345-400', 'curtail_G_way_85203486-400'],
            estimated_max_rho_line: 'relation_6000-400',
            target_max_rho: 0.285,
            target_max_rho_line: 'relation_5674501-400',
        };

        it('names the actions of a combination by what they act on, their ids on hover, and still simulates it by its id', () => {
            const onSimulate = vi.fn();
            render(<ComputedPairsTable {...defaultProps} computedPairsList={[pair]} onSimulate={onSimulate} displayName={displayName} />);
            const first = screen.getByTestId(`pair-${pair.id}-action1`);
            expect(first).toHaveTextContent('Coupling - MANDARINS 400kV');
            expect(first).toHaveAttribute('title', 'open_coupler_VL_way_1271288345-400');
            expect(screen.getByTestId(`pair-${pair.id}-action2`)).toHaveTextContent('Solar - WARANDE 400kV');
            fireEvent.click(screen.getByText('Simulate'));
            expect(onSimulate).toHaveBeenCalledWith(pair.id);
        });

        it('reads a simulated part from its details', () => {
            // The backend's voltage-level hint rides on the topology.
            const topology = { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {}, voltage_level_id: 'VL_way_1271288345-400' };
            const coupling: ActionDetail = {
                description_unitaire: "Ouverture du couplage dans le poste 'MANDARINS 400kV'", rho_before: null, rho_after: null,
                max_rho: 0.7, max_rho_line: 'relation_6000-400', is_rho_reduction: true, action_topology: topology,
            };
            const actionDetails = { 'open_coupler_VL_way_1271288345-400': coupling };
            render(<ComputedPairsTable {...defaultProps} computedPairsList={[pair]} displayName={displayName} actionDetails={actionDetails} />);
            expect(screen.getByTestId(`pair-${pair.id}-action1`)).toHaveTextContent('Coupling - MANDARINS 400kV');
        });

        it('names the lines, their ids on hover', () => {
            render(<ComputedPairsTable {...defaultProps} displayName={displayName}
                computedPairsList={[{ ...pair, simulation: { max_rho: 0.7, max_rho_line: 'relation_5674501-400', is_rho_reduction: true } }]} />);
            expect(screen.getByText('P.ORGL61RQROU').closest('td')).toHaveAttribute('title', 'relation_6000-400');
            expect(screen.getByText(/target:.*28\.5%.*on MANDAL71WARAN/)).toHaveAttribute('title', expect.stringContaining('(relation_5674501-400)'));
            const simulatedLine = screen.getAllByText('MANDAL71WARAN').find(el => el.tagName === 'TD');
            expect(simulatedLine).toHaveAttribute('title', 'relation_5674501-400');
        });
    });
});

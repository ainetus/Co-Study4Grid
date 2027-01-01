// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import CombinationCard from './CombinationCard';
import type { CombinedAction } from '../types';

describe('CombinationCard', () => {
    const estimate: CombinedAction = {
        action_ids: ['act1', 'act2'], betas: [1, 0.9], max_rho: 0.72, max_rho_line: 'L3',
        target_max_rho: 0.72, target_max_rho_line: 'L3', is_rho_reduction: true,
    };
    const simulation = { max_rho: 0.68, max_rho_line: 'L2', is_rho_reduction: true };
    const defaultProps = {
        count: 2,
        estimate: null as CombinedAction | null,
        refusal: null as string | null,
        estimating: false,
        simulation: null,
        simulating: false,
        busy: false,
        monitoringFactor: 0.95,
        onSimulate: vi.fn(),
        displayName: (id: string) => id,
    };

    it.each([0, 1])('says what to do with %i action selected, and offers nothing to simulate', count => {
        render(<CombinationCard {...defaultProps} count={count} />);
        expect(screen.getByTestId('combination-hint')).toHaveTextContent('Select two actions or more');
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        expect(screen.queryByText(/Estimated Effect/)).not.toBeInTheDocument();
    });

    it('keeps its place and its height from no selection to a simulated combination', () => {
        const { rerender } = render(<CombinationCard {...defaultProps} count={0} />);
        const height = () => screen.getByTestId('comparison-card').style.minHeight;
        const empty = height();
        expect(empty).not.toBe('');
        rerender(<CombinationCard {...defaultProps} estimate={estimate} simulation={simulation} />);
        expect(height()).toBe(empty);
        // The table above gives way, never the card.
        expect(screen.getByTestId('comparison-card').style.flexShrink).toBe('0');
    });

    it('waits for the estimate, the simulation being offered at once', () => {
        render(<CombinationCard {...defaultProps} estimating />);
        expect(screen.getByTestId('combination-estimating')).toHaveTextContent('Estimating…');
        expect(screen.getByTestId('simulate-combined-button')).toBeEnabled();
    });

    it('tells the estimated max loading, its line, and how many actions it is of', () => {
        render(<CombinationCard {...defaultProps} count={3} estimate={estimate} />);
        const card = screen.getByTestId('comparison-card');
        expect(card).toHaveTextContent('Estimated Effect (3 actions)');
        expect(card).toHaveTextContent('Estimated Max Loading: 72.0%');
        expect(card).toHaveTextContent('Line: L3');
        expect(screen.queryByTestId('combination-estimating')).not.toBeInTheDocument();
    });

    it('tells the overload being solved when another line is the most loaded', () => {
        const { rerender } = render(<CombinationCard {...defaultProps} estimate={{
            ...estimate, max_rho: 0.82, max_rho_line: 'LOUHAL31PYMON', target_max_rho: 0.2, target_max_rho_line: 'BEON L31CPVAN',
        }} />);
        expect(screen.getByTestId('target-max-rho')).toHaveTextContent(/20\.0%.*BEON L31CPVAN/);
        rerender(<CombinationCard {...defaultProps} estimate={estimate} />);
        expect(screen.queryByTestId('target-max-rho')).not.toBeInTheDocument();
    });

    it('tells why there is no estimate, and still offers the simulation', () => {
        const onSimulate = vi.fn();
        render(<CombinationCard {...defaultProps} refusal="“act1” changes nothing on its own: nothing to combine." onSimulate={onSimulate} />);
        expect(screen.getByTestId('estimate-refusal')).toHaveTextContent('Not estimated. “act1” changes nothing on its own');
        expect(screen.queryByText(/Estimated Max Loading/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByTestId('simulate-combined-button'));
        expect(onSimulate).toHaveBeenCalledTimes(1);
    });

    it('waits for the simulation of its actions, then tells it in place of the button', () => {
        const { rerender } = render(<CombinationCard {...defaultProps} estimate={estimate} simulating busy />);
        expect(screen.getByText(/Simulating combined action/)).toBeInTheDocument();
        expect(screen.queryByTestId('simulate-combined-button')).not.toBeInTheDocument();
        rerender(<CombinationCard {...defaultProps} estimate={estimate} simulation={simulation} />);
        const feedback = screen.getByTestId('simulation-feedback');
        expect(feedback).toHaveTextContent('Actual Max Loading: 68.0%');
        expect(feedback).toHaveTextContent('Line: L2');
        expect(screen.queryByTestId('simulate-combined-button')).not.toBeInTheDocument();
        // The estimate stays beside it, to compare.
        expect(screen.getByTestId('comparison-card')).toHaveTextContent('Estimated Max Loading: 72.0%');
    });

    it('waits its turn while another action is simulated', () => {
        render(<CombinationCard {...defaultProps} estimate={estimate} busy />);
        expect(screen.getByTestId('simulate-combined-button')).toBeDisabled();
    });

    it('says a load flow that diverged, which gives a loading of 0', () => {
        render(<CombinationCard {...defaultProps} simulation={{ max_rho: 0, max_rho_line: '', is_rho_reduction: false, non_convergence: 'MAX_ITERATION_REACHED' }} />);
        const feedback = screen.getByTestId('simulation-feedback');
        expect(feedback).toHaveTextContent('Non-convergence: MAX_ITERATION_REACHED');
        expect(feedback).not.toHaveTextContent('%');
    });

    it('says the part of the network cut off', () => {
        render(<CombinationCard {...defaultProps} simulation={{ ...simulation, is_islanded: true, disconnected_mw: 12.34 }} />);
        expect(screen.getByTestId('simulation-feedback')).toHaveTextContent('Islanding detected (12.3 MW disconnected)');
    });

    it('names the lines, their ids on hover', () => {
        const names: Record<string, string> = { 'relation_5674501-400': 'MANDAL71WARAN', 'relation_6000-400': 'P.ORGL61RQROU' };
        render(<CombinationCard {...defaultProps} displayName={id => names[id] ?? id}
            estimate={{ ...estimate, max_rho_line: 'relation_6000-400', target_max_rho: 0.3, target_max_rho_line: 'relation_5674501-400' }}
            simulation={{ ...simulation, max_rho_line: 'relation_5674501-400' }} />);
        expect(screen.getByText('Line: P.ORGL61RQROU')).toHaveAttribute('title', 'relation_6000-400');
        expect(screen.getByTestId('target-max-rho')).toHaveTextContent('on MANDAL71WARAN');
        expect(screen.getByTestId('target-max-rho')).toHaveAttribute('title', 'relation_5674501-400');
        expect(within(screen.getByTestId('simulation-feedback')).getByText('Line: MANDAL71WARAN')).toHaveAttribute('title', 'relation_5674501-400');
    });
});

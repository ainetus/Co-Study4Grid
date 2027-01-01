// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { api } from '../api';
import type { ActionDetail, ActionTopology, AnalysisResult, CombinedAction } from '../types';
import { combinedId, combinedParts } from '../utils/combinations';
import { interactionLogger } from '../utils/interactionLogger';
import { SELECTION_REST_MS, useCombinationEstimate, type CombinationEstimateArgs } from './useCombinationEstimate';

const detail = (): ActionDetail => ({
    description_unitaire: 'desc', rho_before: [0.9], rho_after: [0.8], max_rho: 0.8, max_rho_line: 'L1', is_rho_reduction: true,
});
const estimateOf = (ids: readonly string[], max_rho = 0.7): CombinedAction => ({
    action_ids: [...ids], betas: ids.map(() => 1), max_rho, max_rho_line: 'L_EST', is_rho_reduction: true,
});
const CONTINGENCY = ['L_FAULTY'];
const details = { a: detail(), b: detail(), c: detail() };
const analysisResult = { actions: {}, action_scores: { disco: {} }, combined_actions: {} } as unknown as AnalysisResult;

describe('useCombinationEstimate', () => {
    let computeSuperposition: MockInstance<typeof api.computeSuperposition>;

    beforeEach(() => {
        vi.useFakeTimers();
        computeSuperposition = vi.spyOn(api, 'computeSuperposition').mockImplementation(async ids => estimateOf(ids));
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    const rest = (ms = SELECTION_REST_MS) => act(() => vi.advanceTimersByTimeAsync(ms));

    /** The hook as the window uses it: the selection, then what else changes. */
    const select = (ids: string[], over: Partial<CombinationEstimateArgs> = {}) => {
        const args = (selected: string[], change: Partial<CombinationEstimateArgs>): CombinationEstimateArgs => ({
            parts: selected.length ? combinedParts(combinedId(selected)) : [], contingency: CONTINGENCY, analysisResult, details, ...change,
        });
        const hook = renderHook((props: CombinationEstimateArgs) => useCombinationEstimate(props), { initialProps: args(ids, over) });
        return {
            ...hook,
            now: (selected: string[], change: Partial<CombinationEstimateArgs> = over) => hook.rerender(args(selected, change)),
        };
    };

    it('asks for nothing under two actions, nor without a contingency', async () => {
        const { result, now } = select([]);
        now(['a']);
        await rest();
        now(['a', 'b'], { contingency: [] });
        await rest();
        expect(computeSuperposition).not.toHaveBeenCalled();
        expect(result.current).toEqual({ estimate: null, refusal: null, estimating: false });
    });

    it('estimates the selected actions together, whatever their number, once the selection rests', async () => {
        const { result, now } = select(['a']);
        now(['a', 'c']);
        expect(result.current.estimating).toBe(true);
        await rest(SELECTION_REST_MS - 1);
        now(['a', 'c', 'b']);
        await rest(SELECTION_REST_MS - 1);
        expect(computeSuperposition).not.toHaveBeenCalled();
        await rest(1);
        // One request, for the three of them: no pair of them on its own.
        expect(computeSuperposition.mock.calls).toEqual([[['a', 'b', 'c'], CONTINGENCY, null]]);
        expect(result.current).toEqual({ estimate: estimateOf(['a', 'b', 'c']), refusal: null, estimating: false });
    });

    it('reads a pair the analysis estimated at once, without a request', async () => {
        const pair = estimateOf(['a', 'b'], 0.61);
        const { result } = select(['b', 'a'], { analysisResult: { ...analysisResult, combined_actions: { 'a+b': pair } } });
        expect(result.current).toEqual({ estimate: pair, refusal: null, estimating: false });
        await rest();
        expect(computeSuperposition).not.toHaveBeenCalled();
    });

    it('tells why the actions cannot be estimated, whoever said it', async () => {
        const { result, now } = select(['a', 'b'], {
            analysisResult: { ...analysisResult, combined_actions: { 'a+b': { action_ids: ['a', 'b'], error: 'same element' } } },
        });
        expect(result.current).toEqual({ estimate: null, refusal: 'same element', estimating: false });
        computeSuperposition.mockResolvedValueOnce({ action_ids: ['a', 'c'], error: 'nothing to combine' });
        now(['a', 'c']);
        await rest();
        expect(result.current).toEqual({ estimate: null, refusal: 'nothing to combine', estimating: false });
    });

    it('says that a request failed, and does not repeat it by itself', async () => {
        computeSuperposition.mockRejectedValueOnce(new Error('Network Error'));
        const { result, now } = select(['a', 'b']);
        await rest();
        expect(result.current).toEqual({ estimate: null, refusal: 'Network Error', estimating: false });
        await rest(60_000);
        expect(computeSuperposition).toHaveBeenCalledTimes(1);
        // Selected afresh, they are asked about again.
        now(['a']);
        now(['a', 'b']);
        expect(result.current.refusal).toBe('Network Error');
        await rest();
        expect(result.current.estimate).toEqual(estimateOf(['a', 'b']));
    });

    it('keeps what it was told: back to a selection, its estimate is there', async () => {
        const { result, now } = select(['a', 'b']);
        await rest();
        now(['a', 'b', 'c']);
        expect(result.current).toEqual({ estimate: null, refusal: null, estimating: true });
        await rest();
        now(['a', 'b']);
        expect(result.current.estimate).toEqual(estimateOf(['a', 'b']));
        await rest();
        expect(computeSuperposition).toHaveBeenCalledTimes(2);
    });

    it('keeps the answer to a selection the operator has left, and shows it on none but its own', async () => {
        let answer: (estimate: CombinedAction) => void = () => {};
        computeSuperposition.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
        const { result, now } = select(['a', 'b']);
        await rest();
        now(['b', 'c']);
        await act(async () => answer(estimateOf(['a', 'b'], 0.99)));
        expect(result.current).toEqual({ estimate: null, refusal: null, estimating: true });
        await rest();
        expect(result.current.estimate).toEqual(estimateOf(['b', 'c']));
        now(['a', 'b']);
        expect(result.current.estimate?.max_rho).toBe(0.99);
    });

    it('asks again once one of the actions is simulated again, with another MW or tap', async () => {
        const { result, now } = select(['a', 'b']);
        await rest();
        now(['a', 'b'], { details: { ...details, a: { ...details.a, description_unitaire: 'starred' } } });
        expect(result.current.estimating).toBe(false);
        now(['a', 'b'], { details: { ...details, c: detail() } });
        expect(result.current.estimating).toBe(false);
        now(['a', 'b'], { details: { ...details, a: detail() } });
        expect(result.current.estimating).toBe(true);
        await rest();
        expect(computeSuperposition).toHaveBeenCalledTimes(2);
        expect(result.current.estimating).toBe(false);
    });

    it('sends each action as its card has it: the backend may have it at another MW, or not at all', async () => {
        const at = (mw: number): ActionTopology => ({ lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {}, loads_p: { LOAD_A: mw } });
        const withA = (mw: number) => ({ ...details, a: { ...detail(), action_topology: at(mw) } });
        const { now } = select(['a', 'b'], { details: withA(12) });
        await rest();
        now(['a', 'b'], { details: withA(9) });
        await rest();
        expect(computeSuperposition.mock.calls.map(([, , content]) => content)).toEqual([{ a: at(12) }, { a: at(9) }]);
    });

    it('asks again after another analysis, which may solve other overloads, and on another contingency', async () => {
        const { result, now } = select(['a', 'b']);
        await rest();
        const another: AnalysisResult = { ...analysisResult, action_scores: { disco: { scores: {} } } };
        now(['a', 'b'], { analysisResult: another });
        expect(result.current.estimating).toBe(true);
        await rest();
        now(['a', 'b'], { analysisResult: another, contingency: ['L_OTHER'] });
        expect(result.current.estimating).toBe(true);
        await rest();
        expect(computeSuperposition.mock.calls.map(([, contingency]) => contingency)).toEqual([CONTINGENCY, CONTINGENCY, ['L_OTHER']]);
    });

    it('waits for an estimate already being asked again, without a request of its own', async () => {
        const pair = estimateOf(['a', 'b']);
        const withPair = (estimate: CombinedAction): AnalysisResult => ({ ...analysisResult, combined_actions: { 'a+b': estimate } });
        const { result, now } = select(['a', 'b'], { analysisResult: withPair({ ...pair, outdated: true }) });
        expect(result.current).toEqual({ estimate: null, refusal: null, estimating: true });
        await rest();
        expect(computeSuperposition).not.toHaveBeenCalled();
        now(['a', 'b'], { analysisResult: withPair(pair) });
        expect(result.current).toEqual({ estimate: pair, refusal: null, estimating: false });
    });

    it('logs each estimate the operator is shown, once', async () => {
        interactionLogger.clear();
        const { now } = select(['a', 'b']);
        await rest();
        now(['a', 'b'], { details: { ...details, c: detail() } });
        now(['a', 'b', 'c']);
        await rest();
        const logged = interactionLogger.getLog().filter(entry => entry.type === 'combine_pair_estimated');
        expect(logged.map(entry => entry.details)).toEqual([
            { action_ids: ['a', 'b'], estimated_max_rho: 0.7, estimated_max_rho_line: 'L_EST' },
            { action_ids: ['a', 'b', 'c'], estimated_max_rho: 0.7, estimated_max_rho_line: 'L_EST' },
        ]);
    });

    it('asks for nothing once the window is closed', async () => {
        const { unmount } = select(['a', 'b']);
        unmount();
        await rest();
        expect(computeSuperposition).not.toHaveBeenCalled();
    });
});

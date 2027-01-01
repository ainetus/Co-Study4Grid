// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { api } from '../api';
import type { ActionDetail, AnalysisResult, CombinedAction } from '../types';
import { outdatedBy } from '../utils/combinations';
import { useOutdatedCombinations } from './useOutdatedCombinations';

const estimateOf = (ids: readonly string[], max_rho: number): CombinedAction => ({
    action_ids: [...ids], betas: ids.map(() => 1), max_rho, max_rho_line: 'L_EST',
});
const analysis = (combined_actions: AnalysisResult['combined_actions'], actions = {}) => ({ actions, combined_actions }) as unknown as AnalysisResult;
const CONTINGENCY = ['L_FAULTY'];

describe('useOutdatedCombinations', () => {
    /** The requests under way, each with the answer to give it. */
    let asked: {
        ids: readonly string[]; contingency: string[]; content: unknown;
        answer: (e: CombinedAction) => Promise<void>; fail: (e: Error) => Promise<void>;
    }[];

    beforeEach(() => {
        asked = [];
        vi.spyOn(api, 'computeSuperposition').mockImplementation((ids, contingency, content) => new Promise((resolve, reject) => {
            asked.push({
                ids, contingency, content,
                answer: e => act(async () => resolve(e)),
                fail: e => act(async () => reject(e)),
            });
        }));
    });
    afterEach(() => { vi.restoreAllMocks(); });

    const follow = (contingency = CONTINGENCY) => renderHook(() => {
        const [result, setResult] = useState<AnalysisResult | null>(analysis({
            'a+b': estimateOf(['a', 'b'], 0.7), 'a+c': estimateOf(['a', 'c'], 0.8), 'b+c': estimateOf(['b', 'c'], 0.9),
        }));
        useOutdatedCombinations(result, setResult, contingency);
        return { combined: result?.combined_actions, setResult };
    });
    const atAnotherMw = (combined: AnalysisResult['combined_actions']) => outdatedBy('a', {} as ActionDetail, undefined, combined);
    /** Action `a` simulated again, with another MW. */
    const simulateAgain = ({ result }: ReturnType<typeof follow>) => act(() => result.current.setResult(
        prev => prev && { ...prev, combined_actions: atAnotherMw(prev.combined_actions) }));

    it('asks for nothing while every estimate holds', () => {
        follow();
        expect(asked).toEqual([]);
    });

    it('asks again, one after the other, the combinations of an action simulated again', async () => {
        const hook = follow();
        simulateAgain(hook);
        expect(asked.map(({ ids, contingency }) => [ids, contingency])).toEqual([[['a', 'b'], CONTINGENCY]]);
        await asked[0].answer(estimateOf(['a', 'b'], 0.6));
        expect(asked.map(({ ids }) => ids)).toEqual([['a', 'b'], ['a', 'c']]);
        expect(hook.result.current.combined?.['a+b']).toEqual(estimateOf(['a', 'b'], 0.6));
        expect(hook.result.current.combined?.['a+c'].outdated).toBe(true);
        await asked[1].answer(estimateOf(['a', 'c'], 0.5));
        expect(asked).toHaveLength(2);
        expect(Object.values(hook.result.current.combined ?? {}).map(({ max_rho, outdated }) => [max_rho, outdated]))
            .toEqual([[0.6, undefined], [0.5, undefined], [0.9, undefined]]);
    });

    it('asks with the actions as their cards have them now', async () => {
        const hook = follow();
        const shedding = { loads_p: { LOAD_A: 12 } };
        act(() => hook.result.current.setResult(prev => prev && {
            ...prev, actions: { a: { action_topology: shedding }, b: {} } as unknown as AnalysisResult['actions'],
            combined_actions: atAnotherMw(prev.combined_actions),
        }));
        expect(asked.map(({ content }) => content)).toEqual([{ a: shedding }]);
        // Another action of the feed changes meanwhile: nothing is asked twice.
        act(() => hook.result.current.setResult(prev => prev && { ...prev, actions: { ...prev.actions } }));
        expect(asked).toHaveLength(1);
    });

    it('drops the answer to an action simulated once more in the meantime, and asks again', async () => {
        const hook = follow();
        simulateAgain(hook);
        simulateAgain(hook);
        expect(asked.map(({ ids }) => ids)).toEqual([['a', 'b'], ['a', 'b']]);
        await asked[0].answer(estimateOf(['a', 'b'], 0.1));
        expect(hook.result.current.combined?.['a+b'].outdated).toBe(true);
        await asked[1].answer(estimateOf(['a', 'b'], 0.6));
        expect(hook.result.current.combined?.['a+b']).toEqual(estimateOf(['a', 'b'], 0.6));
    });

    it('drops the answer to the combinations of another analysis', async () => {
        const hook = follow();
        simulateAgain(hook);
        const another = { 'a+b': estimateOf(['a', 'b'], 0.3) };
        act(() => hook.result.current.setResult(analysis(another)));
        await asked[0].answer(estimateOf(['a', 'b'], 0.6));
        expect(hook.result.current.combined).toBe(another);
        act(() => hook.result.current.setResult(null));
        expect(hook.result.current.combined).toBeUndefined();
        expect(asked).toHaveLength(1);
    });

    it('says of one that could not be asked why, and goes on with the next', async () => {
        const hook = follow();
        simulateAgain(hook);
        await asked[0].fail(new Error('Network Error'));
        expect(hook.result.current.combined?.['a+b']).toEqual({ action_ids: ['a', 'b'], error: 'Network Error' });
        expect(asked.map(({ ids }) => ids)).toEqual([['a', 'b'], ['a', 'c']]);
    });

    it('asks for nothing without a contingency', () => {
        simulateAgain(follow([]));
        expect(asked).toEqual([]);
    });
});

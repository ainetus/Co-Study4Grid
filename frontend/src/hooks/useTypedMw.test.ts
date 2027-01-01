// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { TYPING_REST_MS, useTypedMw, type TypedMwArgs } from './useTypedMw';

const mwOf = (id: string, text: string) => (id.startsWith('disco') || Number.isNaN(parseFloat(text)) ? undefined : parseFloat(text));

describe('useTypedMw', () => {
    const simulate = vi.fn<TypedMwArgs['simulate']>();

    beforeEach(() => {
        vi.useFakeTimers();
        simulate.mockReset();
        simulate.mockResolvedValue();
    });
    afterEach(() => { vi.useRealTimers(); });

    const rest = (ms = TYPING_REST_MS) => act(() => vi.advanceTimersByTimeAsync(ms));
    const rows = (parts: string[]) => {
        const hook = renderHook((over: Partial<TypedMwArgs>) => useTypedMw({ parts, mwOf, busy: false, simulate, ...over }), { initialProps: {} });
        return {
            ...hook,
            type: (id: string, text: string) => act(() => hook.result.current.typeMw(id, text)),
            combine: (selected: string[], busy = false) => hook.rerender({ parts: selected, busy }),
        };
    };

    it('simulates an action being combined at the MW typed for it, once the typing rests', async () => {
        const { result, type } = rows(['ls_a', 'disco_b']);
        type('ls_a', '1');
        expect(result.current.pending).toBe(true);
        await rest(TYPING_REST_MS - 1);
        type('ls_a', '12');
        await rest(TYPING_REST_MS - 1);
        expect(simulate).not.toHaveBeenCalled();
        await rest(1);
        expect(simulate.mock.calls).toEqual([['ls_a', 12]]);
        // Simulated: the field reads the MW the action is at now.
        expect(result.current).toMatchObject({ typed: {}, pending: false });
        await rest();
        expect(simulate).toHaveBeenCalledTimes(1);
    });

    it('leaves the row of an action alone, or combined with none, to its button', async () => {
        const { result, type, combine } = rows(['disco_a', 'disco_b']);
        type('ls_a', '12');
        await rest();
        combine(['ls_a']);
        await rest();
        expect(simulate).not.toHaveBeenCalled();
        expect(result.current).toMatchObject({ typed: { ls_a: '12' }, pending: false });
        // Selected with another one, the MW typed before counts too.
        combine(['disco_b', 'ls_a']);
        expect(result.current.pending).toBe(true);
        await rest();
        expect(simulate.mock.calls).toEqual([['ls_a', 12]]);
    });

    it('waits for no MW: a blank field, or an action that sets none', async () => {
        const { result, type } = rows(['disco_a', 'ls_a']);
        type('ls_a', '');
        type('disco_a', '12');
        expect(result.current.pending).toBe(false);
        await rest();
        expect(simulate).not.toHaveBeenCalled();
        expect(result.current.typed.ls_a).toBe('');
    });

    it('simulates several of them one after the other, and none while another simulation runs', async () => {
        const { result, type, combine } = rows(['ls_a', 'ls_b']);
        combine(['ls_a', 'ls_b'], true);
        type('ls_a', '12');
        type('ls_b', '7');
        await rest();
        expect(simulate).not.toHaveBeenCalled();
        combine(['ls_a', 'ls_b']);
        await rest();
        expect(simulate.mock.calls).toEqual([['ls_a', 12]]);
        expect(result.current.pending).toBe(true);
        await rest();
        expect(simulate.mock.calls).toEqual([['ls_a', 12], ['ls_b', 7]]);
        expect(result.current.pending).toBe(false);
    });

    it('keeps an MW typed while the one before it is simulated, for the next simulation', async () => {
        let done: () => void = () => {};
        simulate.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
        const { result, type } = rows(['ls_a', 'disco_b']);
        type('ls_a', '12');
        await rest();
        type('ls_a', '15');
        await act(async () => done());
        expect(result.current).toMatchObject({ typed: { ls_a: '15' }, pending: true });
        await rest();
        expect(simulate.mock.calls).toEqual([['ls_a', 12], ['ls_a', 15]]);
    });

    it('forgets what is typed when the window closes, and what a row simulated by its button', async () => {
        const { result, type } = rows([]);
        type('ls_a', '12');
        type('ls_b', '7');
        act(() => result.current.settleMw('ls_a', '11'));
        act(() => result.current.settleMw('ls_b', undefined));
        expect(result.current.typed).toEqual({ ls_a: '12', ls_b: '7' });
        act(() => result.current.settleMw('ls_a', '12'));
        expect(result.current.typed).toEqual({ ls_b: '7' });
        act(() => result.current.clearTyped());
        expect(result.current.typed).toEqual({});
    });
});

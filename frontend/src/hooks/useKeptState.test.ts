// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { keptView, useKeptScroll, useKeptState } from './useKeptState';

describe('useKeptState', () => {
    it('gives view_state what the mounted components keep, by name, up to date', () => {
        const strip = renderHook(() => useKeptState('kv_strip_open', false));
        const tabs = renderHook(() => useKeptState('tied_tabs', ['n']));
        expect(keptView()).toEqual({ kv_strip_open: false, tied_tabs: ['n'] });
        act(() => strip.result.current[1](true));
        expect(strip.result.current[0]).toBe(true);
        expect(keptView().kv_strip_open).toBe(true);
        tabs.unmount();
        expect(keptView()).toEqual({ kv_strip_open: true });
        strip.unmount();
        expect(keptView()).toEqual({});
    });

    it('starts a replay from what the log kept', () => {
        const strip = renderHook(() => useKeptState('kv_strip_open', false));
        const place = renderHook(() => useKeptState<{ x: number } | null>('state_table_place', null));
        act(() => {
            window.dispatchEvent(new CustomEvent('cs4g:set-kept', { detail: { state_table_place: { x: 12 } } }));
        });
        expect(place.result.current[0]).toEqual({ x: 12 });
        expect(strip.result.current[0]).toBe(false);
        strip.unmount();
        place.unmount();
    });

    it('says how far an element is scrolled, while it is there, and scrolls it again', () => {
        const ref: { current: HTMLElement | null } = { current: null };
        const dialog = renderHook(() => useKeptScroll('settings_scroll', ref));
        expect(keptView()).toEqual({});
        ref.current = document.createElement('div');
        ref.current.scrollTop = 40;
        expect(keptView()).toEqual({ settings_scroll: 40 });
        window.dispatchEvent(new CustomEvent('cs4g:set-kept', { detail: { settings_scroll: 120 } }));
        window.dispatchEvent(new CustomEvent('cs4g:set-kept', { detail: { kv_strip_open: true } }));
        expect(ref.current.scrollTop).toBe(120);
        dialog.unmount();
        expect(keptView()).toEqual({});
    });

    it('without a name, is a plain state', () => {
        const { result } = renderHook(() => useKeptState(undefined, 1));
        act(() => { window.dispatchEvent(new CustomEvent('cs4g:set-kept', { detail: { undefined: 2 } })); });
        expect(result.current[0]).toBe(1);
        expect(keptView()).toEqual({});
    });
});

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { DOUBLE_CLICK_MS, useClickOrDoubleClick } from './useClickOrDoubleClick';

describe('useClickOrDoubleClick', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    const setup = () => {
        const onClick = vi.fn();
        const onDoubleClick = vi.fn();
        const { result, rerender, unmount } = renderHook(
            (props: { onClick: (k: string) => void }) => useClickOrDoubleClick<string>(props.onClick, onDoubleClick),
            { initialProps: { onClick } },
        );
        return { onClick, onDoubleClick, result, rerender, unmount };
    };

    it('runs a lone click once the double-click window has passed, not before', () => {
        const { onClick, onDoubleClick, result } = setup();
        result.current('wind');
        expect(onClick).not.toHaveBeenCalled();
        vi.advanceTimersByTime(DOUBLE_CLICK_MS - 1);
        expect(onClick).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(onClick).toHaveBeenCalledExactlyOnceWith('wind');
        expect(onDoubleClick).not.toHaveBeenCalled();
    });

    it('runs the double-click alone when a second click follows inside the window', () => {
        const { onClick, onDoubleClick, result } = setup();
        result.current('wind');
        vi.advanceTimersByTime(DOUBLE_CLICK_MS - 20);
        result.current('wind');
        expect(onDoubleClick).toHaveBeenCalledExactlyOnceWith('wind');
        // The click the first press had deferred is gone for good.
        vi.advanceTimersByTime(10 * DOUBLE_CLICK_MS);
        expect(onClick).not.toHaveBeenCalled();
        expect(onDoubleClick).toHaveBeenCalledTimes(1);
    });

    it('reads a second click after the window as another single click', () => {
        const { onClick, onDoubleClick, result } = setup();
        result.current('wind');
        vi.advanceTimersByTime(DOUBLE_CLICK_MS + 5);
        result.current('wind');
        vi.advanceTimersByTime(DOUBLE_CLICK_MS + 5);
        expect(onClick).toHaveBeenCalledTimes(2);
        expect(onDoubleClick).not.toHaveBeenCalled();
    });

    it('times targets apart: two different keys in a row are two single clicks', () => {
        const { onClick, onDoubleClick, result } = setup();
        result.current('wind');
        result.current('gas');
        vi.advanceTimersByTime(DOUBLE_CLICK_MS + 5);
        expect(onClick.mock.calls).toEqual([['wind'], ['gas']]);
        expect(onDoubleClick).not.toHaveBeenCalled();
    });

    it('starts afresh after a double-click: the next press is a first click', () => {
        const { onClick, onDoubleClick, result } = setup();
        result.current('wind');
        result.current('wind');
        result.current('wind');
        expect(onDoubleClick).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(DOUBLE_CLICK_MS + 5);
        expect(onClick).toHaveBeenCalledExactlyOnceWith('wind');
    });

    it('runs the click the latest render holds when it fires', () => {
        const { onClick, result, rerender } = setup();
        const later = vi.fn();
        result.current('wind');
        rerender({ onClick: later });
        vi.advanceTimersByTime(DOUBLE_CLICK_MS + 5);
        expect(later).toHaveBeenCalledExactlyOnceWith('wind');
        expect(onClick).not.toHaveBeenCalled();
    });

    it('drops a pending click when it unmounts', () => {
        const { onClick, result, unmount } = setup();
        result.current('wind');
        unmount();
        vi.advanceTimersByTime(10 * DOUBLE_CLICK_MS);
        expect(onClick).not.toHaveBeenCalled();
    });
});

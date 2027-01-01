// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordFramePlace } from '../utils/screenLog';
import { useFramePlaceLog } from './useFramePlaceLog';

vi.mock('../utils/screenLog', () => ({ recordFramePlace: vi.fn() }));

const observers: (() => void)[] = [];
beforeEach(() => {
    vi.mocked(recordFramePlace).mockClear();
    observers.length = 0;
    vi.stubGlobal('ResizeObserver', class {
        constructor(notify: () => void) { observers.push(notify); }
        observe() {}
        disconnect() {}
    });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('useFramePlaceLog', () => {
    const frame = document.createElement('div');
    const show = (props: { shown: boolean; place: { x: number; y: number } | null }) => {
        const size = { w: 300, h: 200 };
        frame.style.width = '300px';
        frame.style.height = '200px';
        return renderHook((p: typeof props) => useFramePlaceLog({ current: frame }, p.shown, p.place, size), { initialProps: props });
    };

    it('logs a move of the operator, not the place the app opens the window at', () => {
        const { rerender } = show({ shown: true, place: null });
        rerender({ shown: true, place: { x: 10, y: 20 } });
        rerender({ shown: true, place: { x: 10, y: 20 } });
        expect(recordFramePlace).not.toHaveBeenCalled();
        rerender({ shown: true, place: { x: 40, y: 20 } });
        expect(recordFramePlace).toHaveBeenCalledExactlyOnceWith(frame);
    });

    it('says nothing of a window in a browser window of its own', () => {
        const { rerender } = show({ shown: false, place: { x: 10, y: 20 } });
        rerender({ shown: false, place: { x: 40, y: 20 } });
        expect(recordFramePlace).not.toHaveBeenCalled();
        expect(observers).toHaveLength(0);
    });

    it('logs a corner dragged — the browser writes the frame\'s style —, not a size the app gives', () => {
        show({ shown: true, place: { x: 10, y: 20 } });
        act(() => observers[0]());
        expect(recordFramePlace).not.toHaveBeenCalled();
        frame.style.width = '420px';
        act(() => observers[0]());
        expect(recordFramePlace).toHaveBeenCalledExactlyOnceWith(frame);
    });
});

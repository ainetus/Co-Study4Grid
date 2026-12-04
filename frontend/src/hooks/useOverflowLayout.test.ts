// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { DEFAULT_OVERFLOW_LAYOUT, useOverflowLayout } from './useOverflowLayout';
import { interactionLogger } from '../utils/interactionLogger';

describe('useOverflowLayout', () => {
    beforeEach(() => interactionLogger.clear());

    it('starts on Geo, the default', () => {
        const { result } = renderHook(() => useOverflowLayout());
        expect(result.current.overflowLayoutMode).toBe('geo');
        expect(DEFAULT_OVERFLOW_LAYOUT).toBe('geo');
    });

    it('switches the view and logs it — Geo is drawn by the frontend, no server round-trip', () => {
        const { result } = renderHook(() => useOverflowLayout());
        act(() => result.current.handleOverflowLayoutChange('hierarchical'));
        expect(result.current.overflowLayoutMode).toBe('hierarchical');
        act(() => result.current.handleOverflowLayoutChange('geo'));
        expect(result.current.overflowLayoutMode).toBe('geo');
        const toggles = interactionLogger.getLog().filter(e => e.type === 'overflow_layout_mode_toggled');
        expect(toggles.map(e => e.details)).toEqual([{ to: 'hierarchical' }, { to: 'geo' }]);
    });
});

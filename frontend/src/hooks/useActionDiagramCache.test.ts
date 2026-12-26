// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { KEPT_ACTION_PATCHES, useActionDiagramCache } from './useActionDiagramCache';
import type { DiagramPatch } from '../types';

const patch = (reason: string) => ({ patchable: true, reason } as unknown as DiagramPatch);
const setup = () => renderHook(({ key }) => useActionDiagramCache(key), { initialProps: { key: 'L1' } }).result;

describe('useActionDiagramCache', () => {
    it('gives back what was kept of an action, nothing for the others', () => {
        const result = setup();
        const kept = patch('A');
        result.current.keepActionPatch('A', kept);
        expect(result.current.keptActionPatch('A')).toBe(kept);
        expect(result.current.keptActionPatch('B')).toBeUndefined();
    });

    it('keeps the last actions looked at, the oldest making room', () => {
        const result = setup();
        const ids = Array.from({ length: KEPT_ACTION_PATCHES + 1 }, (_, i) => `ACT_${i}`);
        ids.slice(0, -1).forEach(id => result.current.keepActionPatch(id, patch(id)));
        result.current.keepActionPatch(ids[0], patch('again')); // looked at again: no longer the oldest
        result.current.keepActionPatch(ids[KEPT_ACTION_PATCHES], patch('last'));

        expect(result.current.keptActionPatch(ids[1])).toBeUndefined();
        expect(result.current.keptActionPatch(ids[0])?.reason).toBe('again');
        expect(ids.filter(id => result.current.keptActionPatch(id))).toHaveLength(KEPT_ACTION_PATCHES);
    });

    it('forgets one action, or all of them', () => {
        const result = setup();
        ['A', 'B', 'C'].forEach(id => result.current.keepActionPatch(id, patch(id)));
        result.current.forgetActionPatches('A');
        expect(result.current.keptActionPatch('A')).toBeUndefined();
        expect(result.current.keptActionPatch('B')).toBeDefined();
        result.current.forgetActionPatches();
        expect(result.current.keptActionPatch('B')).toBeUndefined();
        expect(result.current.keptActionPatch('C')).toBeUndefined();
    });

    it('forgets everything with the contingency', () => {
        const { result, rerender } = renderHook(({ key }) => useActionDiagramCache(key), { initialProps: { key: 'L1' } });
        result.current.keepActionPatch('A', patch('A'));
        rerender({ key: 'L1' });
        expect(result.current.keptActionPatch('A')).toBeDefined();
        rerender({ key: 'L2' });
        expect(result.current.keptActionPatch('A')).toBeUndefined();
    });
});

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import { setVlLabelHit, vlLabelAt } from './vlLabelHits';

describe('vlLabelHits', () => {
    it('answers for the container that registered, none for another or after forgetting', () => {
        const a = document.createElement('div');
        const b = document.createElement('div');
        expect(vlLabelAt(a, 1, 2)).toBeNull();
        setVlLabelHit(a, (x, y) => (x === 1 && y === 2 ? 'VL_A' : null));
        expect(vlLabelAt(a, 1, 2)).toBe('VL_A');
        expect(vlLabelAt(a, 3, 4)).toBeNull();
        expect(vlLabelAt(b, 1, 2)).toBeNull();
        setVlLabelHit(a, null);
        expect(vlLabelAt(a, 1, 2)).toBeNull();
    });
});

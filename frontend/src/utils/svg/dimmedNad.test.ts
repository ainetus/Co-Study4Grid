// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect } from 'vitest';
import { prepareDimmedNad } from './dimmedNad';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><g class="nad-vl-nodes"><circle r="5"/></g></svg>';

describe('prepareDimmedNad', () => {
    it('parses a string and dims it with a rect beyond the viewBox, after the content', () => {
        const svg = prepareDimmedNad(SVG);
        expect(svg?.getAttribute('width')).toBe('100%');
        expect(svg?.classList.contains('nad-overview-dimmed')).toBe(true);
        const rect = svg?.lastElementChild;
        expect(rect?.getAttribute('class')).toBe('nad-overview-dim-rect');
        expect([rect?.getAttribute('x'), rect?.getAttribute('width')]).toEqual(['-10', '120']);
        expect(rect?.getAttribute('pointer-events')).toBe('none');
    });

    it('clones a mounted element rather than adopting it', () => {
        const mounted = new DOMParser().parseFromString(SVG, 'image/svg+xml').querySelector('svg') as SVGSVGElement;
        const host = document.createElement('div');
        host.appendChild(mounted);
        const svg = prepareDimmedNad(mounted);
        expect(svg).not.toBe(mounted);
        expect(mounted.parentNode).toBe(host);
        expect(mounted.querySelector('.nad-overview-dim-rect')).toBeNull();
    });

    it('has nothing to dim without a source', () => {
        expect(prepareDimmedNad(null)).toBeNull();
        expect(prepareDimmedNad('')).toBeNull();
    });
});

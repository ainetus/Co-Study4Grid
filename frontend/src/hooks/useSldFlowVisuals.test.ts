// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { FlowMetric, ViewMode, VlOverlay } from '../types';
import { useSldFlowVisuals } from './useSldFlowVisuals';
import * as visuals from '../utils/svg/sldFlowVisuals';

vi.mock('../utils/svg/sldFlowVisuals', async () => {
    const actual = await vi.importActual<typeof import('../utils/svg/sldFlowVisuals')>('../utils/svg/sldFlowVisuals');
    return { ...actual, applySldFlowVisuals: vi.fn(actual.applySldFlowVisuals) };
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><g class="sld-extern-cell" id="cell_L1">'
    + '<g class="sld-feeder-info sld-in sld-active-power" id="L1_P"><text class="sld-label">-19</text></g>'
    + '<g class="sld-feeder-info sld-out sld-reactive-power" id="L1_Q"><text class="sld-label">3</text></g>'
    + '</g></svg>';

const overlay: VlOverlay = {
    vlName: 'VL', actionId: null, svg: SVG, loading: false, error: null, tab: 'contingency',
    sldMetadata: JSON.stringify({ feederInfos: [
        { id: 'L1_P', equipmentId: 'L1', side: 'ONE', componentType: 'ARROW_ACTIVE' },
        { id: 'L1_Q', equipmentId: 'L1', side: 'ONE', componentType: 'ARROW_REACTIVE' },
    ] }),
    branch_loading: { L1: [73.4, 74.9] },
};

describe('useSldFlowVisuals', () => {
    let body: HTMLDivElement;
    const label = () => body.querySelector('#L1_P .sld-label')!;
    const run = (view: ViewMode, metric: FlowMetric, o: VlOverlay = overlay) =>
        renderHook(p => useSldFlowVisuals({ current: body }, p.o, p.view, p.metric, 0.95),
            { initialProps: { o, view, metric } });

    beforeEach(() => {
        body = document.createElement('div');
        body.innerHTML = SVG;
        document.body.appendChild(body);
        vi.mocked(visuals.applySldFlowVisuals).mockClear();
    });
    afterEach(() => body.remove());

    it('paints the view, and repaints nothing while its inputs stay the same objects', () => {
        const { rerender } = run('network', 'loading');
        expect(label().textContent).toBe('73%');
        rerender({ o: overlay, view: 'network', metric: 'loading' });
        rerender({ o: { ...overlay }, view: 'network', metric: 'loading' });
        // A new overlay object with the same fields is the same input.
        expect(visuals.applySldFlowVisuals).toHaveBeenCalledTimes(1);
    });

    it('repaints a painting a reconciliation wiped, before the browser paints', () => {
        const { rerender } = run('network', 'loading');
        body.innerHTML = SVG;
        expect(label().textContent).toBe('-19');
        rerender({ o: overlay, view: 'network', metric: 'loading' });
        expect(label().textContent).toBe('73%');
    });

    it('follows the toggles, back to pypowsybl\'s own values in MW Flows', () => {
        const { rerender } = run('network', 'loading');
        rerender({ o: overlay, view: 'network', metric: 'p' });
        expect(label().textContent).toBe('-19');
        expect(visuals.hasSldFlowVisuals(body)).toBe(false);
    });

    it('paints the maneuver preview with the SLD\'s flows — the state before the maneuvers — and repaints its new diagrams', () => {
        // The preview's SVG and metadata, the SLD's own flows (no load flow ran).
        const preview = { ...overlay, svg: `${SVG} `, sldMetadata: `${overlay.sldMetadata} ` };
        const { rerender } = run('network', 'loading', preview);
        expect(label().textContent).toBe('73%');
        body.innerHTML = SVG;
        rerender({ o: { ...preview, svg: `${SVG}  ` }, view: 'network', metric: 'loading' });
        expect(label().textContent).toBe('73%');
        expect(visuals.applySldFlowVisuals).toHaveBeenCalledTimes(2);
    });
});

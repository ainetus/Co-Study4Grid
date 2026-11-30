// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import SldFeederHover from './SldFeederHover';
import type { VlOverlay } from '../types';

const feeder = (id: string, p: string, q: string) =>
    `<g class="sld-extern-cell"><g class="sld-wire" id="wire_${id}"><polyline/></g>`
    + `<g class="sld-feeder-info sld-in sld-active-power" id="${id}_P"><text class="sld-label">${p}</text></g>`
    + `<g class="sld-feeder-info sld-out sld-reactive-power" id="${id}_Q"><text class="sld-label">${q}</text></g>`
    + `<g class="sld-top-feeder" id="${id}_FEEDER"><circle/><text class="sld-label">${id} name</text></g></g>`;

const overlay = (over: Partial<VlOverlay> = {}): VlOverlay => ({
    vlName: 'VL_A',
    actionId: 'act-1',
    svg: `<svg xmlns="http://www.w3.org/2000/svg">${feeder('L1', '-19', '3')}${feeder('LOAD1', '2', '-1')}</svg>`,
    sldMetadata: JSON.stringify({
        nodes: [
            { id: 'L1_FEEDER', equipmentId: 'L1', componentType: 'LINE' },
            { id: 'LOAD1_FEEDER', equipmentId: 'LOAD1', componentType: 'LOAD' },
        ],
        feederInfos: [
            { id: 'L1_P', equipmentId: 'L1', side: 'ONE', componentType: 'ARROW_ACTIVE' },
            { id: 'L1_Q', equipmentId: 'L1', side: 'ONE', componentType: 'ARROW_REACTIVE' },
            { id: 'LOAD1_P', equipmentId: 'LOAD1', componentType: 'ARROW_ACTIVE' },
            { id: 'LOAD1_Q', equipmentId: 'LOAD1', componentType: 'ARROW_REACTIVE' },
        ],
    }),
    loading: false,
    error: null,
    tab: 'action',
    feeder_labels: { L1: { name: null, other_vl: 'VL_B', label: 'VL B 1', kind: 'branch' } },
    branch_loading: { L1: [73.4, 74.9] },
    flow_deltas: { L1: { delta: 30.5, category: 'positive' } },
    loading_deltas: { L1: { delta: 12.4, category: 'positive' } },
    ...over,
});

const names: Record<string, string> = { VL_A: 'Poste A', VL_B: 'Poste B', L1: 'Ligne un' };

function Harness({ vlOverlay, disabled }: { vlOverlay: VlOverlay; disabled?: boolean }) {
    const bodyRef = useRef<HTMLDivElement>(null);
    return (
        <div ref={bodyRef} data-testid="body" style={{ position: 'relative' }}>
            <div dangerouslySetInnerHTML={{ __html: vlOverlay.svg ?? '' }} />
            <SldFeederHover bodyRef={bodyRef} overlay={vlOverlay} displayName={id => names[id] ?? id} disabled={disabled} />
        </div>
    );
}

const tooltip = () => screen.queryByTestId('sld-feeder-tooltip');
const hover = (selector: string, init: MouseEventInit = {}) =>
    fireEvent.mouseMove(document.querySelector(selector)!, { clientX: 40, clientY: 30, ...init });

describe('SldFeederHover', () => {
    afterEach(cleanup);

    it('tells a branch\'s flows and loading when its name is hovered', () => {
        render(<Harness vlOverlay={overlay()} />);
        expect(tooltip()).toBeNull();
        hover('#L1_FEEDER text');
        const tip = tooltip()!;
        expect(tip).toHaveAttribute('data-feeder', 'L1');
        expect(tip).toHaveTextContent('Ligne un');
        expect(tip).toHaveTextContent('P-19 MW');
        expect(tip).toHaveTextContent('Q3 MVAr');
        expect(tip).toHaveTextContent('Loading · Poste A73.4 %');
        expect(tip).toHaveTextContent('Loading · Poste B74.9 %');
        expect(tip).toHaveTextContent('ΔP +30.5 MW');
        expect(tip).toHaveTextContent('Δ loading +12.4 pts');
    });

    it('a load: its flows, no loading, no change', () => {
        render(<Harness vlOverlay={overlay()} />);
        hover('#LOAD1_P');
        const tip = tooltip()!;
        expect(tip).toHaveAttribute('data-feeder', 'LOAD1');
        expect(tip).toHaveTextContent('P2 MW');
        expect(tip).not.toHaveTextContent('Loading');
        expect(tip).not.toHaveTextContent('Δ');
    });

    it('follows the pointer from one feeder to the next, and leaves with it', () => {
        render(<Harness vlOverlay={overlay()} />);
        hover('#L1_P');
        expect(tooltip()).toHaveAttribute('data-feeder', 'L1');
        hover('#LOAD1_FEEDER circle');
        expect(tooltip()).toHaveAttribute('data-feeder', 'LOAD1');
        hover('#wire_LOAD1 polyline');
        expect(tooltip()).toBeNull();
        hover('#L1_P');
        fireEvent.mouseLeave(screen.getByTestId('body'));
        expect(tooltip()).toBeNull();
    });

    it('stays quiet while a button is down: that is a pan', () => {
        render(<Harness vlOverlay={overlay()} />);
        hover('#L1_P');
        expect(tooltip()).not.toBeNull();
        hover('#L1_P', { buttons: 1 });
        expect(tooltip()).toBeNull();
    });

    it('tells nothing over the topology preview, whose flows are stale', () => {
        const { rerender } = render(<Harness vlOverlay={overlay()} />);
        hover('#L1_P');
        expect(tooltip()).not.toBeNull();
        rerender(<Harness vlOverlay={overlay()} disabled />);
        expect(tooltip()).toBeNull();
        hover('#L1_P');
        expect(tooltip()).toBeNull();
    });

    it('a new diagram hides the reading of the old one', () => {
        const { rerender } = render(<Harness vlOverlay={overlay()} />);
        hover('#L1_P');
        expect(tooltip()).not.toBeNull();
        rerender(<Harness vlOverlay={overlay({ svg: overlay().svg + ' ' })} />);
        expect(tooltip()).toBeNull();
        // …and the same feeder can be hovered again in the new one.
        hover('#L1_P');
        expect(tooltip()).toHaveAttribute('data-feeder', 'L1');
    });

    it('stays out of the way of the diagram: it never takes the pointer', () => {
        render(<Harness vlOverlay={overlay()} />);
        hover('#L1_P');
        expect(tooltip()).toHaveStyle({ pointerEvents: 'none', position: 'absolute' });
    });

    it('hovers nothing on an SLD without metadata', () => {
        render(<Harness vlOverlay={overlay({ sldMetadata: null })} />);
        hover('#L1_FEEDER text');
        expect(tooltip()).toBeNull();
    });
});

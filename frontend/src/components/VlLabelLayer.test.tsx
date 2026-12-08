// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import VlLabelLayer, { VL_LABELS_ATTR } from './VlLabelLayer';
import { GESTURE_PROXY_ATTR } from '../utils/svg/canvasProxy';
import { vlLabelAt } from '../utils/svg/vlLabelHits';
import { VL_LABELS_MIN_VLS } from '../utils/svg/vlLabels';
import type { EdgeMeta, MetadataIndex, NodeMeta } from '../types';

// The view maps user units to px 1:1 onto an 800 × 600 layer. A large grid:
// VL0… on a 20-column lattice (120 px by 40 px), so names never meet — except
// VL_X / VL_Y, which sit on the same spot.
const nodes = (n: number): NodeMeta[] => Array.from({ length: n }, (_, i) => ({
    equipmentId: `VL${i}`, svgId: `n${i}`, x: (i % 20) * 120, y: Math.floor(i / 20) * 40,
}));
const index = (list: NodeMeta[], edges: EdgeMeta[] = []): MetadataIndex => ({
    nodesByEquipmentId: new Map(list.map(n => [n.equipmentId, n])),
    nodesBySvgId: new Map(list.map(n => [n.svgId, n])),
    edgesByEquipmentId: new Map(edges.map(e => [e.equipmentId, e])),
    edgesByNode: new Map(),
});
const LARGE = index([
    ...nodes(VL_LABELS_MIN_VLS),
    { equipmentId: 'VL_X', svgId: 'nx', x: 300, y: 300 },
    { equipmentId: 'VL_Y', svgId: 'ny', x: 300, y: 300 },
]);
const SMALL = index(nodes(10));

function Harness({ meta = LARGE, svg = '<svg></svg>', ...rest }: Partial<React.ComponentProps<typeof VlLabelLayer>> & { meta?: MetadataIndex; svg?: string }) {
    const ref = useRef<HTMLDivElement>(null);
    return (
        <div>
            <div ref={ref} data-testid="container" className="svg-container" dangerouslySetInnerHTML={{ __html: svg }} />
            <VlLabelLayer containerRef={ref} metaIndex={meta} {...rest} />
        </div>
    );
}

const names = () => Array.from(document.querySelectorAll('[data-testid="vl-label-layer"] text')).map(t => t.textContent);

const SVG_NS = 'http://www.w3.org/2000/svg';
// pypowsybl 1.14's shape: the box carries the id of the text node VL0's name hangs on.
const svgWithNameOfVl0 = (text: string) => `<svg><foreignObject class="nad-text-nodes"><div class="nad-label-box" id="t0"><div>${text}</div></div></foreignObject></svg>`;
const rect = (width: number, height: number) =>
    ({ left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

describe('VlLabelLayer', () => {
    let rectSpy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(800, 600));
        Object.defineProperty(SVGElement.prototype, 'getScreenCTM', {
            configurable: true, value: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        });
    });
    afterEach(() => {
        vi.restoreAllMocks();
        delete (SVGElement.prototype as { getScreenCTM?: unknown }).getScreenCTM;
    });

    it('names the voltage levels in view of a large grid, and hides pypowsybl\'s own names', async () => {
        render(<Harness displayName={id => (id === 'VL0' ? 'ALPHA 400kV' : id)} />);
        await waitFor(() => expect(names()).toContain('ALPHA 400kV'));
        expect(screen.getByTestId('container')).toHaveAttribute(VL_LABELS_ATTR);
        // In view only: VL19 is 2280 px to the right, VL480 960 px down.
        expect(names()).not.toContain('VL19');
        expect(names()).not.toContain('VL480');
        expect(names()).toContain('VL100');
        const alpha = document.querySelector('text[data-vl="VL0"]');
        expect(alpha?.getAttribute('text-anchor')).toBe('middle');
    });

    it('leaves a small grid to pypowsybl\'s own names', async () => {
        render(<Harness meta={SMALL} />);
        await new Promise(r => setTimeout(r, 20));
        expect(screen.queryByTestId('vl-label-layer')).toBeNull();
        expect(screen.getByTestId('container')).not.toHaveAttribute(VL_LABELS_ATTR);
    });

    it('names the higher voltage first where two names meet, and the contingency\'s ends in bold', async () => {
        const edge = { equipmentId: 'CONT', svgId: 'ec', node1: 'n0', node2: 'n1' } as EdgeMeta;
        const meta = { ...LARGE, edgesByEquipmentId: new Map([['CONT', edge]]) };
        render(<Harness meta={meta} nominalVoltages={{ VL_X: 225, VL_Y: 400 }} emphasis={['CONT']} />);
        await waitFor(() => expect(names()).toContain('VL_Y'));
        expect(names()).not.toContain('VL_X');
        const bold = Array.from(document.querySelectorAll('text.vl-label--important')).map(t => t.getAttribute('data-vl'));
        expect(bold).toContain('VL0');
    });

    it('is silent while the 🏷 VL switch hides the labels, and back when it shows them', async () => {
        render(<Harness />);
        const container = screen.getByTestId('container');
        await waitFor(() => expect(names().length).toBeGreaterThan(0));
        container.classList.add('nad-hide-vl-labels');
        await waitFor(() => expect(names()).toHaveLength(0));
        expect(vlLabelAt(container, 0, 12)).toBeNull();
        container.classList.remove('nad-hide-vl-labels');
        await waitFor(() => expect(names().length).toBeGreaterThan(0));
    });

    it('is hidden during a pan / zoom gesture, whichever renderer, and laid out again after it', async () => {
        render(<Harness />);
        const container = screen.getByTestId('container');
        await waitFor(() => expect(names().length).toBeGreaterThan(0));
        const wrap = screen.getByTestId('vl-label-layer');
        container.classList.add('svg-interacting');
        await waitFor(() => expect(wrap.style.visibility).toBe('hidden'));
        expect(vlLabelAt(container, 0, 12)).toBeNull();
        container.classList.remove('svg-interacting');
        await waitFor(() => expect(wrap.style.visibility).toBe(''));
        container.setAttribute(GESTURE_PROXY_ATTR, '');
        await waitFor(() => expect(wrap.style.visibility).toBe('hidden'));
        container.removeAttribute(GESTURE_PROXY_ATTR);
        await waitFor(() => expect(wrap.style.visibility).toBe(''));
        expect(vlLabelAt(container, 0, 12)).toBe('VL0');
    });

    it('tells the click layer which name is where: under the disk, centred on it', async () => {
        const { unmount } = render(<Harness />);
        const container = screen.getByTestId('container');
        await waitFor(() => expect(names().length).toBeGreaterThan(0));
        // VL0 is at (0, 0): disk 3 px (none drawn) + 2 below it, the box 14 px tall.
        expect(vlLabelAt(container, 0, 12)).toBe('VL0');
        expect(vlLabelAt(container, 0, 40)).toBeNull();
        unmount();
        expect(vlLabelAt(container, 0, 12)).toBeNull();
        expect(container).not.toHaveAttribute(VL_LABELS_ATTR);
    });

    it('underlines the name under the pointer — one class on that name, never a change on the container', async () => {
        render(<Harness />);
        const container = screen.getByTestId('container');
        await waitFor(() => expect(names().length).toBeGreaterThan(0));
        const name = () => document.querySelector('text[data-vl="VL0"]');
        fireEvent.mouseMove(container, { clientX: 0, clientY: 12 });
        expect(name()).toHaveClass('vl-label--hover');
        expect(document.querySelectorAll('.vl-label--hover')).toHaveLength(1);
        fireEvent.mouseMove(container, { clientX: 5, clientY: 400 });
        expect(name()).not.toHaveClass('vl-label--hover');
        fireEvent.mouseMove(container, { clientX: 0, clientY: 12 });
        fireEvent.mouseLeave(container);
        expect(name()).not.toHaveClass('vl-label--hover');
        // A cursor (inherited) or any attribute the CSS reads would restyle the container's whole subtree.
        expect(container.style.cursor).toBe('');
        expect(container.getAttributeNames().sort()).toEqual(['class', 'data-testid', VL_LABELS_ATTR].sort());
    });

    it('names nothing when the labels are switched off from the start, and calls nothing a change', async () => {
        render(<Harness />);
        // Before its first layout (a timer after the mount): the 🏷 VL switch is already off.
        screen.getByTestId('container').classList.add('nad-hide-vl-labels');
        await new Promise(r => setTimeout(r, 20));
        expect(names()).toHaveLength(0);
        expect(vlLabelAt(screen.getByTestId('container'), 0, 12)).toBeNull();
    });

    it('waits for the diagram when it mounts before the <svg> does, and names it once it is there', async () => {
        render(<Harness svg="" />);
        const container = screen.getByTestId('container');
        await new Promise(r => setTimeout(r, 20));
        expect(names()).toHaveLength(0);
        container.appendChild(document.createElementNS(SVG_NS, 'svg'));
        await waitFor(() => expect(names().length).toBeGreaterThan(0));
    });

    it('names no voltage level the kV filter hides', async () => {
        render(<Harness voltageFilter={id => id !== 'VL0'} />);
        await waitFor(() => expect(names()).toContain('VL1'));
        expect(names()).not.toContain('VL0');
    });

    it('falls back to the name pypowsybl drew where there is no other, and reads it again from each new diagram', async () => {
        const vl0 = LARGE.nodesBySvgId.get('n0')!;
        const meta = { ...LARGE, textNodesBySvgId: new Map([['t0', vl0]]) };
        render(<Harness meta={meta} svg={svgWithNameOfVl0('FIRST 400kV')} />);
        await waitFor(() => expect(names()).toContain('FIRST 400kV'));
        // The next diagram mounts a new <svg> in the container: laid out again, its own names read.
        const next = document.createElementNS(SVG_NS, 'svg');
        next.innerHTML = '<foreignObject class="nad-text-nodes"><div class="nad-label-box" id="t0"><div>SECOND 400kV</div></div></foreignObject>';
        screen.getByTestId('container').replaceChildren(next);
        await waitFor(() => expect(names()).toContain('SECOND 400kV'));
        expect(names()).not.toContain('FIRST 400kV');
    });

    it('waits while its tab is hidden, names once it shows, and lets its observer go', async () => {
        const callbacks: Array<() => void> = [];
        const disconnect = vi.fn();
        class FakeResizeObserver {
            constructor(cb: () => void) { callbacks.push(cb); }
            observe() { /* the test calls the callback itself */ }
            unobserve() { /* unused */ }
            disconnect = disconnect;
        }
        Object.defineProperty(window, 'ResizeObserver', { configurable: true, value: FakeResizeObserver });
        try {
            rectSpy.mockReturnValue(rect(0, 0));
            const { unmount } = render(<Harness />);
            await new Promise(r => setTimeout(r, 20));
            expect(names()).toHaveLength(0);
            expect(callbacks.length).toBeGreaterThan(0);
            rectSpy.mockReturnValue(rect(800, 600));
            callbacks.forEach(cb => cb());
            await waitFor(() => expect(names().length).toBeGreaterThan(0));
            unmount();
            expect(disconnect).toHaveBeenCalled();
        } finally {
            delete (window as { ResizeObserver?: unknown }).ResizeObserver;
        }
    });

    it('stays hidden when it is laid out again during a gesture, and names again after it', async () => {
        const { rerender } = render(<Harness />);
        const container = screen.getByTestId('container');
        await waitFor(() => expect(names().length).toBeGreaterThan(0));
        container.classList.add('svg-interacting');
        // The display names arrive late: a new layout is asked for, under the gesture.
        rerender(<Harness displayName={() => 'LATE'} />);
        await new Promise(r => setTimeout(r, 20));
        expect(screen.getByTestId('vl-label-layer').style.visibility).toBe('hidden');
        expect(vlLabelAt(container, 0, 12)).toBeNull();
        container.classList.remove('svg-interacting');
        await waitFor(() => expect(names()).toContain('LATE'));
        expect(screen.getByTestId('vl-label-layer').style.visibility).toBe('');
    });

    it('leaves no timer and no registration behind when it goes before its first layout', async () => {
        const clear = vi.spyOn(globalThis, 'clearTimeout');
        const { unmount } = render(<Harness />);
        const container = screen.getByTestId('container');
        unmount();
        expect(clear).toHaveBeenCalled();
        await new Promise(r => setTimeout(r, 20));
        expect(vlLabelAt(container, 0, 12)).toBeNull();
        expect(container).not.toHaveAttribute(VL_LABELS_ATTR);
    });

    it('logs a layout that takes long, with what it did', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => { /* silenced */ });
        let t = 0;
        vi.spyOn(performance, 'now').mockImplementation(() => (t += 25));
        render(<Harness />);
        await waitFor(() => expect(log.mock.calls.some(c => /\[PERF\] vlLabels:layout: .*\(\d+ voltage levels, \d+ named\)/.test(String(c[0])))).toBe(true));
    });

    it('does not underline a name while a button is down (a drag)', async () => {
        render(<Harness />);
        const container = screen.getByTestId('container');
        await waitFor(() => expect(names().length).toBeGreaterThan(0));
        fireEvent.mouseMove(container, { clientX: 0, clientY: 12, buttons: 1 });
        expect(document.querySelector('.vl-label--hover')).toBeNull();
    });
});

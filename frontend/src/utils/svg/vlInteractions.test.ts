// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MetadataIndex, NodeMeta } from '../../types';
import {
    applyVlNameBoxes, attachVlInteractions, isVirtualBus, VL_DISK_ATTR, VL_NAME_ATTR, VL_SINGLE_CLICK_DELAY_MS,
} from './vlInteractions';
import { CLICK_SLOP_PX, GESTURE_PROXY_ATTR } from './canvasProxy';
import { setVlLabelHit } from './vlLabelHits';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Build a `.svg-container` div holding a NAD-shaped SVG with one VL disk.
const makeContainer = (): { container: HTMLDivElement; disk: SVGCircleElement } => {
    const container = document.createElement('div');
    container.className = 'svg-container';
    const svg = document.createElementNS(SVG_NS, 'svg');
    const vlNodes = document.createElementNS(SVG_NS, 'g');
    vlNodes.setAttribute('class', 'nad-vl-nodes');
    const vlGroup = document.createElementNS(SVG_NS, 'g');
    vlGroup.id = 'vl1-svg';
    const disk = document.createElementNS(SVG_NS, 'circle');
    disk.setAttribute('r', '27.5');
    vlGroup.appendChild(disk);
    vlNodes.appendChild(vlGroup);
    svg.appendChild(vlNodes);
    container.appendChild(svg);
    document.body.appendChild(container);
    return { container, disk };
};

const makeMetaIndex = (): MetadataIndex => {
    const node: NodeMeta = { equipmentId: 'VL_400', svgId: 'vl1-svg', x: 0, y: 0 };
    return {
        nodesByEquipmentId: new Map([['VL_400', node]]),
        nodesBySvgId: new Map([['vl1-svg', node]]),
        edgesByEquipmentId: new Map(),
        edgesByNode: new Map(),
    };
};

const mouse = (type: string, x = 5, y = 5): MouseEvent =>
    new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });

describe('attachVlInteractions', () => {
    let cleanups: Array<() => void> = [];

    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        cleanups.forEach((fn) => fn());
        cleanups = [];
        vi.useRealTimers();
        document.body.innerHTML = '';
    });

    it('is a safe no-op when the container or metadata is missing', () => {
        expect(() => attachVlInteractions(null, makeMetaIndex(), {})()).not.toThrow();
        const { container } = makeContainer();
        expect(() => attachVlInteractions(container, null, {})()).not.toThrow();
    });

    it('does nothing when the metadata index has no nodes', () => {
        const { container, disk } = makeContainer();
        const onSelect = vi.fn();
        const empty: MetadataIndex = {
            nodesByEquipmentId: new Map(),
            nodesBySvgId: new Map(),
            edgesByEquipmentId: new Map(),
            edgesByNode: new Map(),
        };
        cleanups.push(attachVlInteractions(container, empty, { onSelect }));
        disk.dispatchEvent(mouse('mousedown'));
        disk.dispatchEvent(mouse('click'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('fires onSelect with the VL equipment id on a single click (after the delay)', () => {
        const { container, disk } = makeContainer();
        const onSelect = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));

        disk.dispatchEvent(mouse('mousedown'));
        disk.dispatchEvent(mouse('click'));
        expect(onSelect).not.toHaveBeenCalled(); // deferred for the dbl-click window
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).toHaveBeenCalledTimes(1);
        expect(onSelect).toHaveBeenCalledWith('VL_400');
    });

    it('fires onOpenSld and suppresses onSelect on a double click', () => {
        const { container, disk } = makeContainer();
        const onSelect = vi.fn();
        const onOpenSld = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect, onOpenSld }));

        disk.dispatchEvent(mouse('mousedown'));
        disk.dispatchEvent(mouse('click'));
        disk.dispatchEvent(mouse('dblclick'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);

        expect(onOpenSld).toHaveBeenCalledTimes(1);
        expect(onOpenSld).toHaveBeenCalledWith('VL_400');
        expect(onSelect).not.toHaveBeenCalled();
    });

    // Real-world regression: usePanZoom sets pointer-events:none on every
    // SVG child during the gesture, so the browser retargets the resulting
    // `click` / `dblclick` to the container (not the disk). The VL must
    // still be resolved — it is captured from the mousedown, whose hit-test
    // lands on the live disk before the cull is applied.
    it('selects even when the click is retargeted to the container', () => {
        const { container, disk } = makeContainer();
        const onSelect = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));

        disk.dispatchEvent(mouse('mousedown')); // hit-tests the live disk
        container.dispatchEvent(mouse('click')); // retargeted to the container
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).toHaveBeenCalledWith('VL_400');
    });

    it('opens the SLD even when the double-click is retargeted to the container', () => {
        const { container, disk } = makeContainer();
        const onOpenSld = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onOpenSld }));

        disk.dispatchEvent(mouse('mousedown'));
        container.dispatchEvent(mouse('click'));
        disk.dispatchEvent(mouse('mousedown'));
        container.dispatchEvent(mouse('dblclick'));
        expect(onOpenSld).toHaveBeenCalledWith('VL_400');
    });

    it('treats a drag (pointer travel beyond the threshold) as a pan, not a click', () => {
        const { container, disk } = makeContainer();
        const onSelect = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));

        disk.dispatchEvent(mouse('mousedown', 10, 10));
        disk.dispatchEvent(mouse('click', 80, 80)); // moved ~99px → a pan
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('keeps a click that drifts up to the click slop, and only that far', () => {
        const { container, disk } = makeContainer();
        const onSelect = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));

        disk.dispatchEvent(mouse('mousedown', 10, 10));
        disk.dispatchEvent(mouse('click', 10 + CLICK_SLOP_PX, 10));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).toHaveBeenCalledTimes(1);

        disk.dispatchEvent(mouse('mousedown', 10, 10));
        disk.dispatchEvent(mouse('click', 10 + CLICK_SLOP_PX + 1, 10));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('ignores clicks that do not land on a VL disk', () => {
        const { container } = makeContainer();
        const onSelect = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));

        const svg = container.querySelector('svg')!;
        svg.dispatchEvent(mouse('mousedown'));
        svg.dispatchEvent(mouse('click'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('shows the hover tooltip only while the static VL labels are hidden', () => {
        const { container, disk } = makeContainer();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), {
            displayName: (id) => (id === 'VL_400' ? 'PARIS 400kV' : id),
        }));

        // Labels visible → the name is already drawn, so no tooltip.
        disk.dispatchEvent(mouse('mouseover'));
        expect(container.querySelector('.cs4g-vl-hover-tooltip')).toBeNull();
        disk.dispatchEvent(mouse('mouseout'));

        // Labels hidden → tooltip surfaces the friendly name + raw id.
        container.classList.add('nad-hide-vl-labels');
        disk.dispatchEvent(mouse('mouseover'));
        const tip = container.querySelector('.cs4g-vl-hover-tooltip') as HTMLElement;
        expect(tip).not.toBeNull();
        expect(tip.style.display).toBe('block');
        expect(tip.textContent).toBe('PARIS 400kV (VL_400)');

        // Leaving the disk hides the tooltip again.
        disk.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: null }));
        expect(tip.style.display).toBe('none');
    });

    it('ignores hover and clicks while the canvas gesture proxy covers the diagram', () => {
        // The live SVG under the proxy is still at the gesture's start
        // viewBox: what it hit-tests is not what the operator sees.
        const { container, disk } = makeContainer();
        const onSelect = vi.fn();
        const onOpenSld = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect, onOpenSld }));
        container.classList.add('nad-hide-vl-labels');
        container.setAttribute(GESTURE_PROXY_ATTR, '');

        disk.dispatchEvent(mouse('mouseover'));
        expect(container.querySelector('.cs4g-vl-hover-tooltip')).toBeNull();
        disk.dispatchEvent(mouse('mousedown'));
        disk.dispatchEvent(mouse('click'));
        disk.dispatchEvent(mouse('dblclick'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).not.toHaveBeenCalled();
        expect(onOpenSld).not.toHaveBeenCalled();

        // Once the gesture settles, the disk answers again.
        container.removeAttribute(GESTURE_PROXY_ATTR);
        disk.dispatchEvent(mouse('mousedown'));
        disk.dispatchEvent(mouse('click'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).toHaveBeenCalledWith('VL_400');
    });

    it('removes its listeners and tooltip node on teardown', () => {
        const { container, disk } = makeContainer();
        const onSelect = vi.fn();
        const teardown = attachVlInteractions(container, makeMetaIndex(), { onSelect });

        container.classList.add('nad-hide-vl-labels');
        disk.dispatchEvent(mouse('mouseover'));
        expect(container.querySelector('.cs4g-vl-hover-tooltip')).not.toBeNull();

        teardown();
        expect(container.querySelector('.cs4g-vl-hover-tooltip')).toBeNull();

        disk.dispatchEvent(mouse('mousedown'));
        disk.dispatchEvent(mouse('click'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('falls back to the raw id in the tooltip when no displayName is given', () => {
        const { container, disk } = makeContainer();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), {}));
        container.classList.add('nad-hide-vl-labels');
        disk.dispatchEvent(mouse('mouseover'));
        const tip = container.querySelector('.cs4g-vl-hover-tooltip') as HTMLElement;
        expect(tip.textContent).toBe('VL_400');
    });

    it('keeps the tooltip while the pointer moves within the same VL group', () => {
        const { container, disk } = makeContainer();
        const path = document.createElementNS(SVG_NS, 'path');
        (disk.parentNode as Element).appendChild(path); // sibling inside the VL group
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), {}));
        container.classList.add('nad-hide-vl-labels');

        disk.dispatchEvent(mouse('mouseover'));
        const tip = container.querySelector('.cs4g-vl-hover-tooltip') as HTMLElement;
        expect(tip.style.display).toBe('block');

        // Crossing from the circle to a sibling of the SAME group must not hide it.
        disk.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: path }));
        expect(tip.style.display).toBe('block');
    });

    it('reuses a single tooltip node across successive hovers', () => {
        const { container, disk } = makeContainer();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), {}));
        container.classList.add('nad-hide-vl-labels');

        disk.dispatchEvent(mouse('mouseover'));
        disk.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: null }));
        disk.dispatchEvent(mouse('mouseover'));

        expect(container.querySelectorAll('.cs4g-vl-hover-tooltip')).toHaveLength(1);
    });

    it('resolves the VL when the event originates on a nested child element', () => {
        const { container, disk } = makeContainer();
        const path = document.createElementNS(SVG_NS, 'path');
        (disk.parentNode as Element).appendChild(path);
        const onSelect = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));

        path.dispatchEvent(mouse('mousedown'));
        path.dispatchEvent(mouse('click'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).toHaveBeenCalledWith('VL_400');
    });

    it('selects the specific disk that was pressed when several VLs are present', () => {
        const { container } = makeContainer();
        const node2: NodeMeta = { equipmentId: 'VL_225', svgId: 'vl2-svg', x: 100, y: 100 };
        const vlNodes = container.querySelector('.nad-vl-nodes')!;
        const group2 = document.createElementNS(SVG_NS, 'g');
        group2.id = 'vl2-svg';
        const disk2 = document.createElementNS(SVG_NS, 'circle');
        group2.appendChild(disk2);
        vlNodes.appendChild(group2);
        const meta = makeMetaIndex();
        meta.nodesByEquipmentId.set('VL_225', node2);
        meta.nodesBySvgId.set('vl2-svg', node2);

        const onSelect = vi.fn();
        cleanups.push(attachVlInteractions(container, meta, { onSelect }));

        disk2.dispatchEvent(mouse('mousedown'));
        disk2.dispatchEvent(mouse('click'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).toHaveBeenCalledWith('VL_225');
    });

    it('resolves the disk under an occluding edge via the paint stack', () => {
        const { container, disk } = makeContainer();
        // A branch drawn on top of the disk steals the direct hit-test.
        const edge = document.createElementNS(SVG_NS, 'path');
        edge.id = 'edge-1';
        container.querySelector('svg')!.appendChild(edge);

        const onSelect = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));

        // elementsFromPoint returns the occluding edge first, then the disk.
        const orig = document.elementsFromPoint;
        document.elementsFromPoint = vi.fn(() => [edge, disk]) as typeof document.elementsFromPoint;

        edge.dispatchEvent(mouse('mousedown'));
        edge.dispatchEvent(mouse('click'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).toHaveBeenCalledWith('VL_400');
        document.elementsFromPoint = orig;
    });

    // A tab detached to a popup window lives in another document, whose
    // client coordinates the main one knows nothing about.
    it('walks the paint stack of the container\'s own document (a detached window)', () => {
        const popup = document.implementation.createHTMLDocument('popup');
        const container = popup.createElement('div');
        const svg = popup.createElementNS(SVG_NS, 'svg');
        const group = popup.createElementNS(SVG_NS, 'g');
        group.id = 'vl1-svg';
        const disk = popup.createElementNS(SVG_NS, 'circle');
        const edge = popup.createElementNS(SVG_NS, 'path');
        group.appendChild(disk);
        svg.append(group, edge);
        container.appendChild(svg);
        popup.body.appendChild(container);

        const popupStack = vi.fn(() => [edge, disk]);
        const mainStack = vi.fn(() => []);
        popup.elementsFromPoint = popupStack as unknown as typeof popup.elementsFromPoint;
        const orig = document.elementsFromPoint;
        document.elementsFromPoint = mainStack as unknown as typeof document.elementsFromPoint;

        const onSelect = vi.fn();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect, displayName: () => 'Paris' }));
        edge.dispatchEvent(mouse('mousedown'));
        edge.dispatchEvent(mouse('click'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        document.elementsFromPoint = orig;

        expect(onSelect).toHaveBeenCalledWith('VL_400');
        expect(popupStack).toHaveBeenCalledTimes(1);
        expect(mainStack).not.toHaveBeenCalled();

        // Its hover tooltip is created in that window too, labels hidden.
        container.classList.add('nad-hide-vl-labels');
        disk.dispatchEvent(mouse('mouseover'));
        expect(container.querySelector('.cs4g-vl-hover-tooltip')?.ownerDocument).toBe(popup);
    });

    it('opens the SLD (not select) when the VL name box is clicked', () => {
        const { container } = makeContainer();
        const fo = document.createElementNS(SVG_NS, 'foreignObject');
        fo.setAttribute('class', 'nad-text-nodes');
        const box = document.createElement('div');
        box.id = 'vl1-label';
        box.className = 'nad-label-box';
        box.textContent = 'PARIS 400kV';
        fo.appendChild(box);
        container.querySelector('svg')!.appendChild(fo);

        const meta = makeMetaIndex();
        meta.textNodesBySvgId = new Map([['vl1-label', meta.nodesBySvgId.get('vl1-svg')!]]);

        const onSelect = vi.fn();
        const onOpenSld = vi.fn();
        cleanups.push(attachVlInteractions(container, meta, { onSelect, onOpenSld }));

        box.dispatchEvent(mouse('mousedown'));
        box.dispatchEvent(mouse('click'));
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onOpenSld).toHaveBeenCalledWith('VL_400');
        expect(onSelect).not.toHaveBeenCalled();
    });

    // Only substations are labelled on the diagram, by the names every other
    // view reads: a PyPSA virtual bus (a point on a line) shows no label.
    describe('name boxes', () => {
        // `framed`: pypowsybl 1.15 puts each box in a foreignObject of its own
        // (inside `g.nad-text-nodes`) and numbers THAT; up to 1.14 one root
        // foreignObject holds them all and the box carries the id.
        const withNameBox = (text: string, vlId = 'VL_400', framed = false) => {
            const { container, disk } = makeContainer();
            const fo = document.createElementNS(SVG_NS, framed ? 'g' : 'foreignObject');
            fo.setAttribute('class', 'nad-text-nodes');
            const box = document.createElement('div');
            box.className = 'nad-label-box';
            const line = document.createElement('div');
            line.textContent = text;
            box.appendChild(line);
            let frame: SVGElement | HTMLElement = box;
            if (framed) {
                frame = document.createElementNS(SVG_NS, 'foreignObject');
                frame.appendChild(box);
            }
            frame.id = '1';
            fo.appendChild(framed ? frame : box);
            const edges = document.createElementNS(SVG_NS, 'g');
            edges.setAttribute('class', 'nad-text-edges');
            const connector = document.createElementNS(SVG_NS, 'polyline');
            connector.id = '2';
            edges.appendChild(connector);
            const svg = container.querySelector('svg')!;
            svg.appendChild(edges);
            svg.appendChild(fo);
            const meta = makeMetaIndex();
            const node: NodeMeta = { ...meta.nodesBySvgId.get('vl1-svg')!, equipmentId: vlId };
            meta.nodesBySvgId = new Map([['vl1-svg', node]]);
            meta.textNodesBySvgId = new Map([['1', node]]);
            return { container, meta, box, frame, line, connector, disk };
        };

        describe('with a foreignObject around each box (pypowsybl 1.15)', () => {
            it('hides the whole frame and the connector of a virtual bus', () => {
                const { container, meta, frame, connector } = withNameBox(
                    'Liaison 225 kV n°2 Échalas - Le Soleil 225kV', 'VL_virtual_way_130228930_1-225', true);
                cleanups.push(attachVlInteractions(container, meta, { displayName: () => 'Piquage ECHALAS / RIVIERE (LA) 225kV' }));
                expect(frame.style.display).toBe('none');
                expect(connector.style.display).toBe('none');
            });

            it('reads the display name on the name line of the box, leaving the frame whole', () => {
                const { container, meta, box, frame, line } = withNameBox('way_9-225 225kV', 'VL_400', true);
                cleanups.push(attachVlInteractions(container, meta, {
                    displayName: (id) => (id === 'VL_400' ? 'Poste près de BRAVO / CHARLIE 225kV' : id),
                }));
                expect(line.textContent).toBe('Poste près de BRAVO / CHARLIE 225kV');
                expect(box.firstElementChild).toBe(line);
                expect(frame.firstElementChild).toBe(box);
            });

            it('opens the SLD when the box is clicked: the id sits on the frame around it', () => {
                const { container, meta, line } = withNameBox('PARIS 400kV', 'VL_400', true);
                const onOpenSld = vi.fn();
                cleanups.push(attachVlInteractions(container, meta, { onOpenSld }));
                line.dispatchEvent(mouse('mousedown'));
                line.dispatchEvent(mouse('click'));
                expect(onOpenSld).toHaveBeenCalledWith('VL_400');
            });
        });

        it('reads the display name when it differs from the drawn one', () => {
            const { container, meta, line } = withNameBox('way_9-225 225kV');
            cleanups.push(attachVlInteractions(container, meta, {
                displayName: (id) => (id === 'VL_400' ? 'Poste près de BRAVO / CHARLIE 225kV' : id),
            }));
            expect(line.textContent).toBe('Poste près de BRAVO / CHARLIE 225kV');
        });

        it('hides the name box and the connector of a virtual bus', () => {
            const { container, meta, box, connector } = withNameBox(
                'Liaison 225 kV n°2 Échalas - Le Soleil 225kV', 'VL_virtual_way_130228930_1-225');
            cleanups.push(attachVlInteractions(container, meta, { displayName: () => 'Piquage ECHALAS / RIVIERE (LA) 225kV' }));
            expect(box.style.display).toBe('none');
            expect(connector.style.display).toBe('none');
        });

        it('names a virtual bus on hover, labels shown or not', () => {
            const { container, meta, disk } = withNameBox('x', 'VL_virtual_way_1_1-225');
            cleanups.push(attachVlInteractions(container, meta, {
                displayName: (id) => (id === 'VL_virtual_way_1_1-225' ? 'Piquage ALPHA / BRAVO 225kV' : id),
            }));
            disk.dispatchEvent(mouse('mouseover'));
            const tooltip = container.querySelector<HTMLDivElement>('.cs4g-vl-hover-tooltip');
            expect(tooltip?.textContent).toBe('Piquage ALPHA / BRAVO 225kV (VL_virtual_way_1_1-225)');
        });

        it('works on a detached diagram too (the action overview clone)', () => {
            const { container, meta, box } = withNameBox('x', 'VL_virtual_way_1_1-225');
            const clone = container.querySelector('svg')!.cloneNode(true) as SVGSVGElement;
            applyVlNameBoxes(clone, meta.textNodesBySvgId!);
            expect((clone.querySelector('.nad-label-box') as HTMLElement).style.display).toBe('none');
            expect(box.style.display).toBe('');
        });

        it('tells a virtual bus by its id', () => {
            expect(isVirtualBus('VL_virtual_relation_10012409_a_1-225')).toBe(true);
            expect(isVirtualBus('VL_way_1271288345-400')).toBe(false);
        });

        it('leaves a name box alone when the voltage level has no other name', () => {
            const { container, meta, line } = withNameBox('VL_400');
            cleanups.push(attachVlInteractions(container, meta, { displayName: (id) => id }));
            expect(line.textContent).toBe('VL_400');
            const plain = withNameBox('PARIS 400kV');
            cleanups.push(attachVlInteractions(plain.container, plain.meta, {}));
            expect(plain.line.textContent).toBe('PARIS 400kV');
        });
    });

    // VlLabelLayer draws the names of a large grid over the diagram and takes no
    // pointer events (a press on one still pans): the click layer finds a name by
    // position, and what is drawn on top is what is clicked.
    describe('names a layer draws over the diagram', () => {
        const withNames = () => {
            const { container, disk } = makeContainer();
            const meta = makeMetaIndex();
            const other: NodeMeta = { equipmentId: 'VL_225', svgId: 'vl2-svg', x: 0, y: 0 };
            meta.nodesByEquipmentId.set('VL_225', other);
            meta.nodesBySvgId.set('vl2-svg', other);
            // VL_225's name covers (7, 9) — on the disk of VL_400.
            setVlLabelHit(container, (x, y) => (x === 7 && y === 9 ? 'VL_225' : x === 7 && y === 9000 ? 'VL_UNKNOWN' : null));
            return { container, disk, meta };
        };

        it('opens the SLD on a click on a name, even where a disk lies under it', () => {
            const { container, disk, meta } = withNames();
            const onSelect = vi.fn();
            const onOpenSld = vi.fn();
            cleanups.push(attachVlInteractions(container, meta, { onSelect, onOpenSld }));
            disk.dispatchEvent(mouse('mousedown', 7, 9));
            disk.dispatchEvent(mouse('click', 7, 9));
            expect(onOpenSld).toHaveBeenCalledTimes(1);
            expect(onOpenSld).toHaveBeenCalledWith('VL_225');
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            expect(onSelect).not.toHaveBeenCalled();
        });

        it('opens the SLD on a double click on a name, and leaves a press elsewhere to the disk', () => {
            const { container, disk, meta } = withNames();
            const onSelect = vi.fn();
            const onOpenSld = vi.fn();
            cleanups.push(attachVlInteractions(container, meta, { onSelect, onOpenSld }));
            disk.dispatchEvent(mouse('mousedown', 7, 9));
            disk.dispatchEvent(mouse('dblclick', 7, 9));
            expect(onOpenSld).toHaveBeenCalledWith('VL_225');
            onOpenSld.mockClear();
            disk.dispatchEvent(mouse('mousedown', 1, 1));
            disk.dispatchEvent(mouse('click', 1, 1));
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            expect(onSelect).toHaveBeenCalledWith('VL_400');
            expect(onOpenSld).not.toHaveBeenCalled();
        });

        it('lets a drag from a name pan, and ignores a name of a voltage level the diagram does not know', () => {
            const { container, disk, meta } = withNames();
            const onOpenSld = vi.fn();
            cleanups.push(attachVlInteractions(container, meta, { onOpenSld }));
            disk.dispatchEvent(mouse('mousedown', 7, 9));
            disk.dispatchEvent(mouse('click', 7 + CLICK_SLOP_PX + 1, 9));
            expect(onOpenSld).not.toHaveBeenCalled();
            container.dispatchEvent(mouse('mousedown', 7, 9000));
            container.dispatchEvent(mouse('click', 7, 9000));
            expect(onOpenSld).not.toHaveBeenCalled();
        });

        it('finds nothing while the gesture proxy covers the diagram', () => {
            const { container, disk, meta } = withNames();
            const onOpenSld = vi.fn();
            container.setAttribute(GESTURE_PROXY_ATTR, '');
            cleanups.push(attachVlInteractions(container, meta, { onOpenSld }));
            disk.dispatchEvent(mouse('mousedown', 7, 9));
            disk.dispatchEvent(mouse('click', 7, 9));
            expect(onOpenSld).not.toHaveBeenCalled();
        });
    });

    // The overflow graph (Geo view) draws its own ring and name over the NAD:
    // they say which voltage level they stand on, and answer as the NAD's do.
    describe('glyphs a view draws itself', () => {
        const withGlyphs = () => {
            const { container } = makeContainer();
            const svg = container.querySelector('svg')!;
            const glyph = (tag: string, attr: string, vlId: string) => {
                const el = document.createElementNS(SVG_NS, tag);
                el.setAttribute(attr, vlId);
                svg.appendChild(el);
                return el;
            };
            return {
                container,
                ring: glyph('circle', VL_DISK_ATTR, 'VL_400'),
                name: glyph('text', VL_NAME_ATTR, 'VL_400'),
                stray: glyph('text', VL_NAME_ATTR, 'VL_UNKNOWN'),
            };
        };

        it('opens the SLD on one click on the name, like a name box', () => {
            const { container, name } = withGlyphs();
            const onSelect = vi.fn();
            const onOpenSld = vi.fn();
            cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect, onOpenSld }));
            name.dispatchEvent(mouse('mousedown'));
            name.dispatchEvent(mouse('click'));
            expect(onOpenSld).toHaveBeenCalledWith('VL_400');
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            expect(onSelect).not.toHaveBeenCalled();
        });

        it('selects on a click on the ring and opens the SLD on a double-click, like the disk', () => {
            const { container, ring } = withGlyphs();
            const onSelect = vi.fn();
            const onOpenSld = vi.fn();
            cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect, onOpenSld }));
            ring.dispatchEvent(mouse('mousedown'));
            ring.dispatchEvent(mouse('click'));
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            expect(onSelect).toHaveBeenCalledWith('VL_400');
            expect(onOpenSld).not.toHaveBeenCalled();
            ring.dispatchEvent(mouse('mousedown'));
            ring.dispatchEvent(mouse('dblclick'));
            expect(onOpenSld).toHaveBeenCalledWith('VL_400');
        });

        it('leaves alone a glyph of a voltage level the diagram does not know', () => {
            const { container, stray } = withGlyphs();
            const onSelect = vi.fn();
            const onOpenSld = vi.fn();
            cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect, onOpenSld }));
            stray.dispatchEvent(mouse('mousedown'));
            stray.dispatchEvent(mouse('click'));
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            expect(onSelect).not.toHaveBeenCalled();
            expect(onOpenSld).not.toHaveBeenCalled();
        });

        it('names the voltage level on hover over its ring, not over its name (already drawn)', () => {
            const { container, ring, name } = withGlyphs();
            container.classList.add('nad-hide-vl-labels');
            cleanups.push(attachVlInteractions(container, makeMetaIndex(), {}));
            name.dispatchEvent(mouse('mouseover'));
            expect(container.querySelector('.cs4g-vl-hover-tooltip')).toBeNull();
            ring.dispatchEvent(mouse('mouseover'));
            const tooltip = container.querySelector<HTMLDivElement>('.cs4g-vl-hover-tooltip');
            expect(tooltip?.style.display).toBe('block');
            expect(tooltip?.textContent).toBe('VL_400');
        });
    });

    it('does not fire a queued single-click after teardown', () => {
        const { container, disk } = makeContainer();
        const onSelect = vi.fn();
        const teardown = attachVlInteractions(container, makeMetaIndex(), { onSelect });

        disk.dispatchEvent(mouse('mousedown'));
        disk.dispatchEvent(mouse('click')); // queues the deferred select…
        teardown();                          // …then we tear down within the window
        vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
        expect(onSelect).not.toHaveBeenCalled();
    });

    // The paint-stack fallback hit-tests the whole diagram (~33 ms on the
    // European grid): a press only pays it once it turns out to be a click.
    describe('the paint-stack fallback waits for the click', () => {
        const withEdge = () => {
            const { container, disk } = makeContainer();
            const edge = document.createElementNS(SVG_NS, 'path');
            edge.id = 'edge-1';
            container.querySelector('svg')!.appendChild(edge);
            const stack = vi.fn((): Element[] => [edge, disk]);
            const orig = document.elementsFromPoint;
            document.elementsFromPoint = stack as unknown as typeof document.elementsFromPoint;
            cleanups.push(() => { document.elementsFromPoint = orig; });
            return { container, disk, edge, stack };
        };

        it('never runs for a press that travels (a pan)', () => {
            const { container, edge, stack } = withEdge();
            const onSelect = vi.fn();
            cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));
            edge.dispatchEvent(mouse('mousedown', 10, 10));
            expect(stack).not.toHaveBeenCalled();
            container.dispatchEvent(mouse('click', 80, 80)); // retargeted, ~99 px away
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            expect(stack).not.toHaveBeenCalled();
            expect(onSelect).not.toHaveBeenCalled();
        });

        it('runs once, on the click, at the press point', () => {
            const { container, edge, stack } = withEdge();
            const onSelect = vi.fn();
            cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));
            edge.dispatchEvent(mouse('mousedown', 12, 7));
            expect(stack).not.toHaveBeenCalled();
            container.dispatchEvent(mouse('click', 13, 8));
            expect(stack).toHaveBeenCalledTimes(1);
            expect(stack).toHaveBeenCalledWith(12, 7);
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            expect(onSelect).toHaveBeenCalledWith('VL_400');
        });

        it('serves a double-click once per press: the SLD opens, no select', () => {
            const { container, edge, stack } = withEdge();
            const onSelect = vi.fn();
            const onOpenSld = vi.fn();
            cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect, onOpenSld }));
            edge.dispatchEvent(mouse('mousedown'));
            container.dispatchEvent(mouse('click'));
            edge.dispatchEvent(mouse('mousedown'));
            container.dispatchEvent(mouse('click'));
            container.dispatchEvent(mouse('dblclick'));
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            expect(stack).toHaveBeenCalledTimes(2);
            expect(onOpenSld).toHaveBeenCalledWith('VL_400');
            expect(onSelect).not.toHaveBeenCalled();
        });

        it('still finds the disk when the press made the diagram transparent (classic path)', () => {
            const { container, edge, stack } = withEdge();
            // usePanZoom's own mousedown handler may run first: the classic
            // path sets `.svg-interacting` (pointer-events: none) on the press
            // and drops it on mouseup, before the click.
            container.addEventListener('mousedown', () => container.classList.add('svg-interacting'));
            container.addEventListener('mouseup', () => container.classList.remove('svg-interacting'));
            const hitTestable = stack.getMockImplementation()!;
            stack.mockImplementation(() => (container.classList.contains('svg-interacting') ? [] : hitTestable()));
            const onSelect = vi.fn();
            cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));
            edge.dispatchEvent(mouse('mousedown'));
            container.dispatchEvent(mouse('mouseup'));
            container.dispatchEvent(mouse('click'));
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            expect(onSelect).toHaveBeenCalledWith('VL_400');
        });

        it('is never owed for a press on the disk itself', () => {
            const { container, disk, stack } = withEdge();
            const onSelect = vi.fn();
            cleanups.push(attachVlInteractions(container, makeMetaIndex(), { onSelect }));
            disk.dispatchEvent(mouse('mousedown'));
            disk.dispatchEvent(mouse('click'));
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            expect(stack).not.toHaveBeenCalled();
            expect(onSelect).toHaveBeenCalledWith('VL_400');
        });
    });

    it('does not throw when the optional handlers are omitted', () => {
        const { container, disk } = makeContainer();
        cleanups.push(attachVlInteractions(container, makeMetaIndex(), {}));
        expect(() => {
            disk.dispatchEvent(mouse('mousedown'));
            disk.dispatchEvent(mouse('click'));
            vi.advanceTimersByTime(VL_SINGLE_CLICK_DELAY_MS);
            disk.dispatchEvent(mouse('mousedown'));
            disk.dispatchEvent(mouse('dblclick'));
        }).not.toThrow();
    });
});

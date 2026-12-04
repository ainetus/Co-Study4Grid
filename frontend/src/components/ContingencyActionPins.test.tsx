// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { useRef } from 'react';
import ContingencyActionPins from './ContingencyActionPins';
import { interactionLogger } from '../utils/interactionLogger';
import type { ActionDetail, EdgeMeta, MetadataIndex, NodeMeta } from '../types';

const makeMetaIndex = (): MetadataIndex => {
    const nodes: NodeMeta[] = [
        { equipmentId: 'VL_N1', svgId: 'svg-n1', x: 0, y: 0 },
        { equipmentId: 'VL_N2', svgId: 'svg-n2', x: 100, y: 0 },
    ];
    const edges: EdgeMeta[] = [{ equipmentId: 'LINE_A', svgId: 'svg-line-a', node1: 'svg-n1', node2: 'svg-n2' }];
    return {
        nodesByEquipmentId: new Map(nodes.map(n => [n.equipmentId, n] as const)),
        nodesBySvgId: new Map(nodes.map(n => [n.svgId, n] as const)),
        edgesByEquipmentId: new Map(edges.map(e => [e.equipmentId, e] as const)),
        edgesByNode: new Map(),
    };
};

const ACTIONS: Record<string, ActionDetail> = {
    disco_LINE_A: {
        description_unitaire: 'Open LINE_A', rho_before: null, rho_after: null, max_rho: 0.5, max_rho_line: 'LINE_A',
        is_rho_reduction: true,
        action_topology: { lines_ex_bus: { LINE_A: -1 }, lines_or_bus: { LINE_A: -1 }, gens_bus: {}, loads_bus: {} },
    },
};

const N1_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 -50 300 300">'
    + '<g class="nad-vl-nodes"><circle r="20"/></g><g id="svg-line-a"><line x1="0" y1="0" x2="100" y2="0"/></g></svg>';

/** The N-1 tab's container, its live SVG mounted, and the pins over it. */
function Harness({ enabled, onActionSelect = vi.fn() }: { enabled: boolean; onActionSelect?: (id: string) => void }) {
    const ref = useRef<HTMLDivElement | null>(null);
    return (
        <div>
            <div ref={el => { if (el && !el.firstChild) el.innerHTML = N1_SVG; ref.current = el; }} data-testid="n1-container" />
            <ContingencyActionPins
                containerRef={ref} svg={N1_SVG} visible enabled={enabled}
                actions={ACTIONS} n1MetaIndex={makeMetaIndex()} monitoringFactor={0.95}
                overloadedLines={[]} onActionSelect={onActionSelect}
            />
        </div>
    );
}

const pinOf = (root: HTMLElement, id: string) => root.querySelector(`g.nad-action-overview-pin[data-action-id="${id}"]`);

describe('ContingencyActionPins — the action pins on the N-1 tab', () => {
    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('pins the actions into the live N-1 SVG — no dimming — and leaves when turned off', () => {
        const { getByTestId, rerender } = render(<Harness enabled />);
        const host = getByTestId('n1-container');
        expect(pinOf(host, 'disco_LINE_A')).not.toBeNull();
        expect(host.querySelector('.nad-overview-dim-rect')).toBeNull();

        rerender(<Harness enabled={false} />);
        expect(host.querySelector('.nad-action-overview-pins')).toBeNull();
    });

    it('opens the pin\'s card on a click, as on the Geo view', () => {
        vi.useFakeTimers();
        interactionLogger.clear();
        const onActionSelect = vi.fn();
        const { getByTestId, queryByTestId } = render(<Harness enabled onActionSelect={onActionSelect} />);
        fireEvent.click(pinOf(getByTestId('n1-container'), 'disco_LINE_A')!);
        act(() => { vi.advanceTimersByTime(300); });
        const popover = queryByTestId('action-overview-popover');
        expect(popover).not.toBeNull();
        expect(interactionLogger.getLog().map(e => e.type)).toContain('overview_pin_clicked');
    });
});

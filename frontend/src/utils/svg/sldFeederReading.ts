// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type { VlOverlay } from '../../types';
import { isPrintedNumber, parsePrintedNumber } from './loadingVisuals';
import { lookupEquipment, parseSldMetadata } from './sldMetadata';

/**
 * What the SLD tells about a feeder when the operator hovers it — the SLD's
 * counterpart of the NAD's branch tooltip (`BranchLabelLayer`): its flows and
 * its loading, whichever view the diagram tabs are in (the Loading % view
 * hides the MW behind the percentages, MW hides the loading), and their change
 * on an N-1 / action SLD.
 *
 * The SLD draws one end of each branch: its P / Q are read off the arrows
 * (their text as pypowsybl printed it, whatever the view has painted over it),
 * while the loading is known at both ends (`branch_loading`).
 */
export type SldReadingData = Pick<VlOverlay,
    'sldMetadata' | 'vlName' | 'feeder_labels' | 'branch_loading' | 'flow_deltas'
    | 'reactive_flow_deltas' | 'asset_deltas' | 'loading_deltas'>;

export interface SldFeederReading {
    equipmentId: string;
    /** Display name, else the feeder's label, else the id. */
    name: string;
    /** A branch has a loading; a load, a generator… only its flows. */
    kind: 'branch' | 'injection';
    /** Active / reactive power at the end drawn here, as printed (MW / MVAr). */
    p: number | null;
    q: number | null;
    /** The voltage level drawn, and the far end of a branch. */
    vl: string;
    farVl: string | null;
    /** A branch's loading (%), the end drawn here first; `null` for an end without a limit. */
    loading: { here: number | null; far: number | null } | null;
    /** Change vs the reference state (N for N-1, N-1 for an action), when the SLD carries one. */
    deltaP?: number;
    deltaQ?: number;
    deltaLoading?: number;
}

/** The feeders of an SLD: what its metadata ids stand for. */
export interface SldFeederIndex {
    /** SVG id → equipment id, for the nodes and arrows of every equipment drawn with P / Q arrows (an id with dots also as pypowsybl sanitizes it). */
    feederOf: Map<string, string>;
    /** Equipment id → the branch end its arrows draw (`ONE` / `TWO`); none for an injection. */
    sideOf: Map<string, string>;
}

export const buildSldFeederIndex = (sldMetadata: string | null | undefined): SldFeederIndex => {
    const entries = parseSldMetadata(sldMetadata);
    const withArrows = new Set<string>();
    const sideOf = new Map<string, string>();
    for (const e of entries) {
        if (!e.componentType?.startsWith('ARROW')) continue;
        withArrows.add(e.equipmentId);
        if (e.side && !sideOf.has(e.equipmentId)) sideOf.set(e.equipmentId, e.side);
    }
    const feederOf = new Map<string, string>();
    for (const e of entries) {
        if (!withArrows.has(e.equipmentId)) continue;
        feederOf.set(e.id, e.equipmentId);
        // pypowsybl sometimes writes dots as underscores in the SVG ids only.
        feederOf.set(e.id.replace(/\./g, '_'), e.equipmentId);
    }
    return { feederOf, sideOf };
};

/**
 * The feeder under the pointer: the first ancestor of `target` (up to
 * `container`) that the metadata names — a feeder's symbol and name, or one of
 * its P / Q arrows. Wires, switches and busbars are not feeders.
 */
export const findHoveredFeeder = (target: Element | null, container: Element, index: SldFeederIndex): string | null => {
    for (let el = target; el && el !== container; el = el.parentElement) {
        if (!el.id) continue;
        const equipmentId = index.feederOf.get(el.id);
        if (equipmentId) return equipmentId;
    }
    return null;
};

/** The value a P / Q arrow printed, before any view rewrote it (`1,550` → 1550). */
const printedValue = (arrow: Element): number | null => {
    const label = arrow.querySelector('.sld-label');
    if (!label) return null;
    const text = label.getAttribute('data-original-text') ?? label.textContent ?? '';
    return isPrintedNumber(text) ? parsePrintedNumber(text) : null;
};

/** The feeder's reading: its arrows are looked up in `container`, its data in `data`. */
export const readSldFeeder = (
    equipmentId: string,
    container: Element,
    index: SldFeederIndex,
    data: SldReadingData,
    displayName?: (id: string) => string,
): SldFeederReading => {
    let p: number | null = null;
    let q: number | null = null;
    container.querySelectorAll('.sld-feeder-info').forEach(arrow => {
        if (index.feederOf.get(arrow.id) !== equipmentId) return;
        if (arrow.classList.contains('sld-active-power')) p = printedValue(arrow);
        else if (arrow.classList.contains('sld-reactive-power')) q = printedValue(arrow);
    });

    const feeder = lookupEquipment(data.feeder_labels, equipmentId);
    const named = displayName?.(equipmentId);
    const vlName = (id: string) => displayName?.(id) ?? id;

    const side = index.sideOf.get(equipmentId);
    const ends = lookupEquipment(data.branch_loading, equipmentId);
    const isBranch = side !== undefined || ends !== undefined;
    let loading: SldFeederReading['loading'] = null;
    if (ends) {
        const here = side === 'TWO' ? 1 : 0;
        loading = { here: ends[here] ?? null, far: ends[1 - here] ?? null };
    }

    const flowDelta = lookupEquipment(data.flow_deltas, equipmentId);
    const reactiveDelta = lookupEquipment(data.reactive_flow_deltas, equipmentId);
    const assetDelta = lookupEquipment(data.asset_deltas, equipmentId);
    return {
        equipmentId,
        name: named && named !== equipmentId ? named : (feeder?.label ?? equipmentId),
        kind: isBranch ? 'branch' : 'injection',
        p,
        q,
        vl: vlName(data.vlName),
        farVl: feeder?.other_vl ? vlName(feeder.other_vl) : null,
        loading,
        deltaP: flowDelta?.delta ?? assetDelta?.delta_p,
        deltaQ: reactiveDelta?.delta ?? assetDelta?.delta_q,
        deltaLoading: lookupEquipment(data.loading_deltas, equipmentId)?.delta,
    };
};

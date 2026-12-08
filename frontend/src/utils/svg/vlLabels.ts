// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

/**
 * Readable voltage-level names over a large NAD, in CSS px whatever the zoom
 * (components/VlLabelLayer.tsx).
 *
 * pypowsybl draws a name as big as the disk it belongs to, in user units: on a
 * large grid (the disks are boosted, never enough) it is a ~4 px speck at the
 * zoom where a region is in view, readable only far in — while the flow values
 * (BranchLabelLayer) read at any zoom. The names get the same treatment: each
 * time the view settles the voltage levels in view are ranked — the ones the
 * operator is looking at first (the contingency's and the overloads' ends),
 * then by voltage, then by the number of branches — and each name is set under
 * its disk, unless it would overlap one already placed (zoom in to read it).
 * The overflow graph's names in the Geo view are laid out the same way
 * (overflowGeoRender.ts).
 */

import type { MetadataIndex, NodeMeta } from '../../types';
import { CollisionGrid, type Point } from './branchLabels';
import { isVirtualBus } from './vlInteractions';

/**
 * A grid with at least this many voltage levels is a large one — the
 * threshold of the large-grid boost (svgBoost.ts) — and its own names are
 * specks. A smaller grid keeps pypowsybl's: they read at its native zoom.
 */
export const VL_LABELS_MIN_VLS = 500;

/** The names' font (the `.vl-label` rule of App.css), CSS px; the box a name takes (its text + a margin), CSS px. */
export const VL_LABEL_PX = 11;
export const VL_LABEL_FONT_FAMILY = 'Inter, system-ui, Avenir, Helvetica, Arial, sans-serif';
export const VL_LABEL_HEIGHT_PX = 14;
const PAD_X_PX = 3;
/** Between a disk and its name; a disk never counts smaller than this (zoomed out they shrink to dots). */
const DISK_GAP_PX = 2;
const DISK_MIN_PX = 3;
/** Names are kept apart by this much. */
const NAME_GAP_PX = 2;
/** A disk this far outside the layer still names itself into it. */
const VIEW_MARGIN_PX = 160;
/** The most names drawn at once. */
export const VL_LABELS_MAX = 600;

export interface VlLabelItem {
    /** The voltage level's equipment id. */
    id: string;
    /** Its disk's centre, user units. */
    at: Point;
    text: string;
    /** Names compete for room by rank. */
    rank: number;
    /** On the contingency or an overload: set first, in bold. */
    important: boolean;
}

export interface PlacedVlLabel {
    id: string;
    /** Centre of the name's box, CSS px from the layer's top-left corner. */
    x: number;
    y: number;
    /** The box's width, CSS px. */
    w: number;
    text: string;
    important: boolean;
}

export interface VlLabelSources {
    /** The name every other view reads. */
    displayName?: (id: string) => string;
    /** The name pypowsybl drew, for a voltage level that has no other. */
    nativeNames?: ReadonlyMap<string, string>;
    /** Voltage level → nominal voltage (kV), for the rank. */
    nominalVoltages?: Readonly<Record<string, number>>;
    /** Branch ids whose end voltage levels are named first: the contingency, the overloaded lines. */
    emphasis?: readonly string[];
    /** The kV filter's test: a voltage level it hides has no name. */
    inRange?: ((vlId: string) => boolean) | null;
}

/** Whether a diagram is large enough for this layer to name its voltage levels. */
export const isLargeNad = (metaIndex: MetadataIndex | null | undefined): boolean =>
    !!metaIndex && metaIndex.nodesBySvgId.size >= VL_LABELS_MIN_VLS;

/**
 * The voltage levels to name, with what ranks them. A PyPSA virtual bus — a
 * point on a line, not a substation — has no name on the diagram.
 */
export const buildVlLabelItems = (metaIndex: MetadataIndex, src: VlLabelSources = {}): VlLabelItem[] => {
    const { displayName, nativeNames, nominalVoltages, inRange } = src;
    const important = new Set<string>();
    for (const branch of src.emphasis ?? []) {
        const edge = metaIndex.edgesByEquipmentId.get(branch);
        if (!edge) continue;
        for (const svgId of [edge.node1, edge.node2]) {
            const vl = metaIndex.nodesBySvgId.get(svgId)?.equipmentId;
            if (vl) important.add(vl);
        }
    }
    const items: VlLabelItem[] = [];
    metaIndex.nodesBySvgId.forEach((node: NodeMeta, svgId) => {
        const id = node.equipmentId;
        if (isVirtualBus(id) || (inRange && !inRange(id))) return;
        if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) return;
        const friendly = displayName?.(id);
        const text = friendly && friendly !== id ? friendly : (nativeNames?.get(id) ?? id);
        const isImportant = important.has(id);
        const kv = nominalVoltages?.[id] ?? 0;
        const degree = metaIndex.edgesByNode.get(svgId)?.length ?? 0;
        items.push({ id, at: [node.x, node.y], text, rank: (isImportant ? 1e9 : 0) + kv * 1e3 + degree, important: isImportant });
    });
    return items;
};

/**
 * The pypowsybl names of a mounted NAD, by voltage level: the first line of
 * each label box, which carries the id in one of two shapes (on the
 * `.nad-label-box` up to pypowsybl 1.14, on a `foreignObject` around it from
 * 1.15 — see applyVlNameBoxes).
 */
export const readNativeVlNames = (root: ParentNode, textNodesBySvgId: ReadonlyMap<string, NodeMeta> | undefined): Map<string, string> => {
    const names = new Map<string, string>();
    if (!textNodesBySvgId) return names;
    root.querySelectorAll('.nad-label-box[id], .nad-text-nodes > foreignObject[id]').forEach(el => {
        const vl = textNodesBySvgId.get(el.id);
        if (!vl) return;
        const box = el.matches('.nad-label-box') ? el : el.querySelector('.nad-label-box');
        const text = (box?.firstElementChild ?? box)?.textContent?.trim();
        if (text) names.set(vl.equipmentId, text);
    });
    return names;
};

/**
 * A name's text width, CSS px: measured on a canvas when `canvas()` gives one
 * (a browser — asked once, lazily), estimated from the length of the text when
 * it does not (jsdom). Cached by text and weight.
 */
export const createNameMeasurer = (
    canvas: () => CanvasRenderingContext2D | null,
): ((text: string, important: boolean) => number) => {
    const widths = new Map<string, number>();
    let ctx: CanvasRenderingContext2D | null | undefined;
    return (text, important) => {
        const key = `${important ? 'b' : 'n'}${text}`;
        let w = widths.get(key);
        if (w !== undefined) return w;
        if (ctx === undefined) ctx = canvas();
        if (ctx) {
            ctx.font = `${important ? 700 : 600} ${VL_LABEL_PX}px ${VL_LABEL_FONT_FAMILY}`;
            w = ctx.measureText(text).width;
        } else {
            w = text.length * VL_LABEL_PX * 0.62;
        }
        widths.set(key, w);
        return w;
    };
};

export interface VlLabelLayout {
    /** The layer, CSS px. */
    width: number;
    height: number;
    /** User units → CSS px from the layer's top-left corner. */
    project: (p: Point) => Point;
    /** A disk's radius on screen, CSS px. */
    diskPx: number;
    /** A name's text width, CSS px. */
    measure: (text: string, important: boolean) => number;
    max?: number;
}

/**
 * Name the voltage levels in view: by rank, each under its disk, the ones that
 * would overlap a name already placed left out. Items are not modified.
 */
export const layoutVlLabels = (items: readonly VlLabelItem[], opts: VlLabelLayout): PlacedVlLabel[] => {
    const { width, height, project, measure } = opts;
    const max = opts.max ?? VL_LABELS_MAX;
    const inView: Array<{ item: VlLabelItem; x: number; y: number }> = [];
    for (const item of items) {
        const [x, y] = project(item.at);
        if (x < -VIEW_MARGIN_PX || x > width + VIEW_MARGIN_PX || y < -VIEW_MARGIN_PX || y > height + VIEW_MARGIN_PX) continue;
        inView.push({ item, x, y });
    }
    // Ids are unique: a tie on the rank is broken by the id, so the same view is always named the same.
    inView.sort((a, b) => b.item.rank - a.item.rank || (a.item.id < b.item.id ? -1 : 1));
    const grid = new CollisionGrid(NAME_GAP_PX);
    const placed: PlacedVlLabel[] = [];
    const below = Math.max(opts.diskPx, DISK_MIN_PX) + DISK_GAP_PX;
    for (const { item, x, y } of inView) {
        if (placed.length >= max) break;
        const w = measure(item.text, item.important) + 2 * PAD_X_PX;
        const top = y + below;
        const box = { x0: x - w / 2, y0: top, x1: x + w / 2, y1: top + VL_LABEL_HEIGHT_PX };
        // Wholly off the layer: nothing to read.
        if (box.x1 < 0 || box.x0 > width || box.y1 < 0 || box.y0 > height) continue;
        if (!grid.free(box)) continue;
        grid.add(box);
        placed.push({ id: item.id, x, y: top + VL_LABEL_HEIGHT_PX / 2, w, text: item.text, important: item.important });
    }
    return placed;
};

/** The voltage level whose name covers a point of the layer (CSS px), if any. Names keep apart: at most one. */
export const vlLabelAtPoint = (placed: readonly PlacedVlLabel[], x: number, y: number): string | null => {
    for (const l of placed) {
        if (Math.abs(x - l.x) <= l.w / 2 && Math.abs(y - l.y) <= VL_LABEL_HEIGHT_PX / 2) return l.id;
    }
    return null;
};

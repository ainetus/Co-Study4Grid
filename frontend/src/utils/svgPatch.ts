// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

//
// SVG DOM recycling — apply an N-1 or action patch to a clone of the
// N-state SVG instead of fetching and parsing a fresh ~20 MB NAD.
//
// The pypowsybl NAD always renders with identical layout, node
// positions, and element IDs when called with `fixed_positions` from
// `grid_layout.json`. That invariant lets us clone the already-loaded
// N SVGSVGElement and patch only what differs in the target state, so
// that the clone reads as the NAD pypowsybl would draw of it:
//   - the flow values, and the way their arrows point; none on the
//     branches out of service (`no_flow_edges`);
//   - the open branches (`disconnected_edges`, `half_open_edges`):
//     dashed on their open half;
//   - the buses out of their voltage range (`voltage_alerts`);
//   - the substations whose buses changed (`vl_subtrees`), which the
//     server had pypowsybl draw: spliced in at the clone's scale.
//
// What the server could not draw is returned as `{patchable: false}`;
// the caller must fall back to the full NAD.
//
// This module exposes two primitives that should be composed by
// `useDiagrams` and never coupled to React state directly:
//   - `cloneBaseSvg(base)` — deep-clone without touching the original.
//   - `applyPatchToClone(clone, metaIndex, patch)` — in-place mutation.
//
// Backup attributes:
//   `data-patched-flow` — set on [foreignObject|text] nodes whose text
//                         we overwrite with the target-state flow label.
//                         Distinct from `data-original-text` (owned by
//                         `applyDeltaVisuals`) so delta-mode and patch
//                         mutations can coexist without clobbering
//                         each other's restore paths. The way the arrow
//                         beside it points follows the restored text.
//   `.nad-disconnected` — pypowsybl's own class for an open half; the CSS
//                         rule in App.css renders it dashed.
//
// See docs/performance/history/svg-dom-recycling.md for the full
// rationale and benchmark results.

import type { DiagramData, DiagramPatch, MetadataIndex } from '../types';
import { invalidateIdMapCache } from './svgUtils';
import { resetFlowVisuals } from './svg/loadingVisuals';
import { removeActionPinLayers } from './svg/actionPinRender';
import { boostFragment } from './svg/svgBoost';

const DISCONNECTED = 'nad-disconnected';
const VOLTAGE_FLAGS = { over: 'nad-overvoltage', under: 'nad-undervoltage' } as const;

/** pypowsybl's flow arrows: `in` for a negative flow, `out` otherwise. */
const FLOW_ARROWS = {
    in: { css: 'nad-arrow-in', d: 'M-10 -10 H10 L0 10z' },
    out: { css: 'nad-arrow-out', d: 'M-10 10 H10 L0 -10z' },
} as const;

/**
 * The data a patched diagram carries from its patch — overloads, flow and
 * asset deltas, the Loading view's loading and its deltas, the load-flow
 * status — next to the cloned SVG. One place for the N-1 and the action
 * paths, so a field the patch gains cannot reach one and miss the other.
 */
export const patchDiagramFields = (patch: DiagramPatch): Omit<DiagramData, 'svg' | 'metadata'> => ({
    lines_overloaded: patch.lines_overloaded,
    lines_overloaded_rho: patch.lines_overloaded_rho,
    lines_overloaded_rho_before: patch.lines_overloaded_rho_before,
    flow_deltas: patch.flow_deltas,
    reactive_flow_deltas: patch.reactive_flow_deltas,
    asset_deltas: patch.asset_deltas,
    branch_loading: patch.branch_loading,
    loading_deltas: patch.loading_deltas,
    lf_converged: patch.lf_converged,
    lf_status: patch.lf_status,
});

/**
 * Deep-clone the N-state SVGSVGElement. The N tab keeps the original;
 * the returned clone is the one that gets patched and then injected
 * into the N-1 or Action containers. The N tab may be decorated (Loading
 * view), so the clone is reset to pypowsybl's own labels first; the N-1
 * one may carry the action pins (Contingency tab), which it leaves behind.
 */
export const cloneBaseSvg = (baseSvg: SVGSVGElement): SVGSVGElement => {
    const clone = baseSvg.cloneNode(true) as SVGSVGElement;
    resetFlowVisuals(clone);
    removeActionPinLayers(clone);
    return clone;
};

/** Point the arrow of a flow — its `edgeInfo` group — the way `inwards` says. */
const pointArrow = (infoEl: Element, inwards: boolean) => {
    const [from, to] = inwards ? [FLOW_ARROWS.out, FLOW_ARROWS.in] : [FLOW_ARROWS.in, FLOW_ARROWS.out];
    const arrow = infoEl.querySelector(`.${from.css}`);
    if (!arrow) return;
    arrow.classList.replace(from.css, to.css);
    arrow.setAttribute('d', to.d);
};

/**
 * Reverse any patch mutations previously applied to `container`.
 *
 * Called once at the top of `applyPatchToClone` so re-applying a
 * different patch on the same clone is idempotent.
 */
const resetPriorPatch = (container: Element) => {
    // Restore the flows patched with an absolute value: the text, the way
    // its arrow points (pypowsybl's, the sign of the text), and the ones
    // hidden on a branch without a flow.
    container.querySelectorAll('[data-patched-flow]').forEach(el => {
        const original = el.getAttribute('data-patched-flow') ?? '';
        el.textContent = original;
        el.removeAttribute('data-patched-flow');
        const infoEl = el.parentElement;
        if (!infoEl) return;
        pointArrow(infoEl, original.startsWith('-'));
        infoEl.removeAttribute('display');
    });

    // Drop the dashed-disconnected marker — but on the 3-winding
    // transformers, which no patch describes.
    const threeWindings = container.querySelector('.nad-3wt-edges');
    container.querySelectorAll(`.${DISCONNECTED}`).forEach(el => {
        if (!threeWindings?.contains(el)) el.classList.remove(DISCONNECTED);
    });
};

/**
 * Format a flow value (MW or MVar) the way pypowsybl does for NAD
 * edge-info labels: rounded to whole numbers, `1,305` past the thousand.
 */
const formatFlowValue = (value: number): string => {
    const rounded = Math.round(value) || 0;
    const digits = rounded.toString();
    return Math.abs(rounded) < 1000 ? digits : digits.replace(/\B(?=(\d{3})+$)/g, ',');
};

/**
 * Overwrite the text of a single edge terminal. Backs up the original
 * in `data-patched-flow` so the patch is reversible.
 *
 * `infoEl` is typically a `<g>` node that wraps a `<foreignObject>` or
 * `<text>` with the numeric label; we descend into it and rewrite every
 * leaf text/foreignObject we find (same DOM traversal as
 * `applyDeltaVisuals`).
 */
const patchEdgeInfoText = (
    infoEl: Element,
    label: string,
) => {
    infoEl.querySelectorAll('foreignObject, text').forEach(t => {
        if (!t.hasAttribute('data-patched-flow')) {
            t.setAttribute('data-patched-flow', t.textContent ?? '');
        }
        t.textContent = label;
    });
};

/** Write the flow at a single edge terminal: its value and its arrow. */
const patchFlow = (infoEl: Element, value: number) => {
    patchEdgeInfoText(infoEl, formatFlowValue(value));
    pointArrow(infoEl, value < 0);
};

/**
 * Mark a branch as open, as pypowsybl does: the half of the line and the
 * transformer winding of `openEnd` — of both ends when it is not given, and
 * the branch itself then —, and what is drawn in the middle: a phase
 * shifter's arrow, an HVDC line's converters.
 */
const markOpen = (edgeEl: Element, openEnd?: number) => {
    const open = (el: Element | undefined | null) => el?.classList.add(DISCONNECTED);
    if (openEnd === undefined) open(edgeEl);
    const halves = edgeEl.querySelectorAll('.nad-edge-path');
    const windings = edgeEl.querySelectorAll('.nad-winding');
    for (const end of openEnd === undefined ? [1, 2] : [openEnd]) {
        open(halves[end - 1]);
        open(windings[end - 1]);
    }
    open(edgeEl.querySelector('.nad-pst-arrow, .nad-hvdc'));
};

/** The id a bus is drawn under: the base diagram's, or ours for a bus only a redrawn substation has. */
const busElementId = (metaIndex: MetadataIndex, busId: string): string =>
    metaIndex.busSvgIds?.get(busId) ?? `nad-bus-${busId}`;

/**
 * Parse a single SVG fragment (e.g. `<g id="nad-vl-X">...</g>`) into
 * an `Element` ready to splice into a live SVGSVGElement. Wraps the
 * fragment in an `<svg>` with the SVG namespace so the inner element
 * inherits the right namespace URI (required for subsequent
 * `querySelector` calls and CSS matching).
 */
const parseSvgFragment = (fragment: string): Element | null => {
    try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(
            `<svg xmlns="http://www.w3.org/2000/svg">${fragment}</svg>`,
            'image/svg+xml',
        );
        const first = doc.documentElement.firstElementChild;
        return first ?? null;
    } catch {
        return null;
    }
};

type VlSubtreeEntry = NonNullable<DiagramPatch['vl_subtrees']>[string];

/**
 * Import a fragment pypowsybl drew in a focused diagram into the clone, at
 * the clone's scale: in place of the element `targetSvgId`, or with the
 * other flows for an edge info, which the clone has none of yet.
 *
 * pypowsybl assigns positional svgIds per diagram (`nad-vl-0`, `nad-l-3`,
 * `17`, ...), so the sub-diagram's ids mean other elements in the main one.
 * The fragment's root takes `targetSvgId` (else the halo clone, contingency
 * halo and delta visuals would fail to find it and silently skip decorating
 * it) and its inner elements lose theirs, but the buses (`buses`: id in the
 * fragment → bus), whose voltage flag a later patch may move.
 */
const spliceFragment = (
    clonedSvg: SVGSVGElement,
    metaIndex: MetadataIndex,
    idMap: Map<string, Element>,
    fragment: string,
    targetSvgId: string,
    { buses, isEdgeInfo = false }: { buses?: Record<string, string>; isEdgeInfo?: boolean } = {},
): Element | null => {
    const newEl = parseSvgFragment(fragment);
    if (!newEl) return null;
    try {
        const imported = clonedSvg.ownerDocument!.importNode(newEl, true) as Element;
        imported.querySelectorAll('[id]').forEach(el => {
            const busId = buses?.[el.id];
            if (busId === undefined) {
                el.removeAttribute('id');
                return;
            }
            el.setAttribute('id', busElementId(metaIndex, busId));
            idMap.set(el.id, el);
        });
        imported.setAttribute('id', targetSvgId);
        boostFragment(clonedSvg, imported, isEdgeInfo);
        const oldEl = idMap.get(targetSvgId);
        if (oldEl) oldEl.replaceWith(imported);
        else clonedSvg.querySelector('.nad-edge-infos')?.appendChild(imported);
        idMap.set(targetSvgId, imported);
        return imported;
    } catch (e) {
        console.warn('[svgPatch] splice failed for', targetSvgId, e);
        return null;
    }
};

/**
 * Splice each VL-node subtree from the patch payload into the cloned
 * base diagram: for every `(vlId, { node_svg })` entry, the
 * `<g id="nad-vl-{vlId}">` of the clone (via the base metadata index)
 * is swapped for the fragment. The fragment's `transform` attribute
 * matches the main diagram's position (pypowsybl uses the same
 * `fixed_positions`), so the splice is geometrically identical to a
 * native full-NAD render for that VL.
 *
 * Run BEFORE the disconnected-edges and flow-label passes so those
 * subsequent passes operate on the freshly-spliced DOM (their
 * lookups go through `idMap`, kept up to date).
 *
 * Any per-VL parse / lookup failure is logged and skipped; the rest
 * of the patch still applies. Global failures are caught in the
 * caller, which falls back to the full-NAD endpoint.
 */
const spliceVlSubtrees = (
    clonedSvg: SVGSVGElement,
    baseMetaIndex: MetadataIndex,
    vlSubtrees: Record<string, VlSubtreeEntry>,
    idMap: Map<string, Element>,
) => {
    for (const [vlId, entry] of Object.entries(vlSubtrees)) {
        const nodeMeta = baseMetaIndex.nodesByEquipmentId.get(vlId);
        const targetSvgId = nodeMeta?.svgId ?? `nad-vl-${vlId}`;
        if (!idMap.has(targetSvgId)) {
            console.warn('[svgPatch] VL subtree splice — no live node for', vlId, targetSvgId);
            continue;
        }
        if (!spliceFragment(clonedSvg, baseMetaIndex, idMap, entry.node_svg, targetSvgId, { buses: entry.buses })) {
            console.warn('[svgPatch] VL subtree splice — fragment parse failed for', vlId);
            continue;
        }

        // Splice every edge fragment that pypowsybl rendered for this
        // focused sub-diagram. Each one replaces the corresponding
        // edge in the cloned base so the branch's piercing geometry
        // at the target VL matches the new bus count. The flows at its
        // ends stay where the base diagram has them (the boost spread
        // the overlapping ones); they are added to a branch that had
        // none.
        for (const [edgeEqId, edgeEntry] of Object.entries(entry.edge_fragments ?? {})) {
            const edgeMeta = baseMetaIndex.edgesByEquipmentId.get(edgeEqId);
            if (!edgeMeta?.svgId || !idMap.has(edgeMeta.svgId)) continue;
            spliceFragment(clonedSvg, baseMetaIndex, idMap, edgeEntry.svg, edgeMeta.svgId);
            [edgeMeta.edgeInfo1, edgeMeta.edgeInfo2].forEach((info, i) => {
                const infoSvg = edgeEntry.infos?.[i];
                if (!info || !infoSvg || idMap.has(info.svgId)) return;
                spliceFragment(clonedSvg, baseMetaIndex, idMap, infoSvg, info.svgId, { isEdgeInfo: true });
            });
        }
    }
};

/** Move pypowsybl's voltage flags to the buses out of their range in the target state. */
const patchVoltageFlags = (
    metaIndex: MetadataIndex,
    alerts: NonNullable<DiagramPatch['voltage_alerts']>,
    idMap: Map<string, Element>,
) => {
    for (const side of ['over', 'under'] as const) {
        for (const busId of alerts[side]) {
            idMap.get(busElementId(metaIndex, busId))?.classList.add(VOLTAGE_FLAGS[side]);
        }
    }
};

/**
 * Build a `Map<id, Element>` over the entire cloned SVG subtree.
 *
 * CRITICAL for performance: the flow-label loop touches ~2 × N edges
 * (p1 + p2 terminals) on large grids — N ≈ 11 k branches on
 * `bare_env_20240828T0100Z`. Doing
 * `clonedSvg.querySelector('[id=...]')` inside that loop is
 * O(n_dom_nodes) per call — with ~200 k DOM nodes, that's billions of
 * operations and locks the browser tab (observed as "Page not
 * responding" before this cache was added).
 *
 * One `querySelectorAll('[id]')` is O(n_dom_nodes) total; subsequent
 * `Map.get` lookups are O(1) each. Overall cost drops from O(E·D) to
 * O(D + E).
 */
const buildSvgIdMap = (svg: SVGSVGElement): Map<string, Element> => {
    const map = new Map<string, Element>();
    svg.querySelectorAll('[id]').forEach(el => map.set(el.id, el));
    return map;
};

/**
 * Apply `patch` to the cloned SVG in place. Returns the element and the
 * metadata index the caller should associate with it in `DiagramsState`.
 *
 * The base-state metadata index (layout + IDs are identical across N,
 * N-1, action variants) is reused verbatim — we don't rebuild it here.
 *
 * No-op when `patch.patchable` is false; the caller must fall back to
 * the full-NAD endpoint in that case.
 */
export const applyPatchToClone = (
    clonedSvg: SVGSVGElement,
    baseMetaIndex: MetadataIndex,
    patch: DiagramPatch,
): { svgElement: SVGSVGElement; metaIndex: MetadataIndex } => {
    if (!patch.patchable) {
        return { svgElement: clonedSvg, metaIndex: baseMetaIndex };
    }

    resetPriorPatch(clonedSvg);

    const { edgesByEquipmentId } = baseMetaIndex;
    const idMap = buildSvgIdMap(clonedSvg);
    const infosOf = (equipmentId: string): (Element | undefined)[] => {
        const edge = edgesByEquipmentId.get(equipmentId);
        return [edge?.edgeInfo1, edge?.edgeInfo2].map(info => (info ? idMap.get(info.svgId) : undefined));
    };

    // The base state's voltage flags, before the substations of this one come in.
    if (patch.voltage_alerts) {
        const flags = Object.values(VOLTAGE_FLAGS);
        clonedSvg.querySelectorAll(flags.map(css => `.${css}`).join(','))
            .forEach(el => el.classList.remove(...flags));
    }

    // 0. Splice per-VL node subtrees before anything else. When a
    //    node-merging / node-splitting / coupling action — or a
    //    contingency — changed the buses of one or more VLs, the
    //    backend shipped pypowsybl-native `<g id="nad-vl-*">`
    //    fragments; we swap them into the clone so the concentric
    //    multi-circle rendering matches the target state. No-op when
    //    the `vl_subtrees` field is absent or empty.
    if (patch.vl_subtrees && Object.keys(patch.vl_subtrees).length > 0) {
        spliceVlSubtrees(clonedSvg, baseMetaIndex, patch.vl_subtrees, idMap);
    }
    if (patch.voltage_alerts) patchVoltageFlags(baseMetaIndex, patch.voltage_alerts, idMap);

    // 1. Overwrite absolute flow labels. The N SVG embeds N-state flow
    //    values inside each edge's edgeInfo1/edgeInfo2; the patch
    //    carries the target-state absolute values we must render.
    const absFlows = patch.absolute_flows;
    if (absFlows && absFlows.p1) {
        const p1 = absFlows.p1;
        const p2 = absFlows.p2 ?? {};
        for (const edgeId in p1) {
            const [info1, info2] = infosOf(edgeId);
            if (info1) patchFlow(info1, p1[edgeId]);
            const p2Val = p2[edgeId];
            if (info2 && p2Val !== undefined) patchFlow(info2, p2Val);
        }
    }

    //    pypowsybl writes none on a branch without a flow (out of
    //    service, de-energised): hidden, the text emptied for the
    //    readers of the values.
    for (const equipmentId of patch.no_flow_edges ?? []) {
        for (const info of infosOf(equipmentId)) {
            if (!info) continue;
            patchEdgeInfoText(info, '');
            info.setAttribute('display', 'none');
        }
    }

    // 2. Mark the open branches — out of service before the contingency,
    //    the contingency itself, any the action opened. The CSS rule in
    //    App.css renders `.nad-disconnected` with `stroke-dasharray`,
    //    matching pypowsybl's native disconnected-branch look.
    for (const equipmentId of patch.disconnected_edges ?? []) {
        const svgId = edgesByEquipmentId.get(equipmentId)?.svgId;
        const el = svgId ? idMap.get(svgId) : undefined;
        if (el) markOpen(el, patch.half_open_edges?.[equipmentId]);
    }

    // 3. Invalidate the cached idMap for any container the clone is
    //    about to be injected into. We don't know the container yet
    //    (MemoizedSvgContainer does the `replaceChildren` call), but
    //    the call is safe no-op until the clone is mounted. Callers
    //    should also `invalidateIdMapCache(container)` after mount so
    //    highlight passes rebuild their WeakMap against the new DOM.
    const parent = clonedSvg.parentElement;
    if (parent) invalidateIdMapCache(parent);

    return { svgElement: clonedSvg, metaIndex: baseMetaIndex };
};

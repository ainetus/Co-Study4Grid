// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import type { MetadataIndex, NodeMeta } from '../../types';
import { colors } from '../../styles/tokens';
import { CLICK_SLOP_PX, GESTURE_PROXY_ATTR } from './canvasProxy';
import { vlLabelAt } from './vlLabelHits';

/**
 * Interactive voltage-level disk behaviours for the NAD diagram:
 *
 *   1. Hover  — a lightweight floating tooltip with the VL name, shown
 *               only while the on-diagram VL labels are hidden (the
 *               `nad-hide-vl-labels` class, toggled by the `🏷 VL`
 *               button). When the labels are visible the name is already
 *               drawn, so the tooltip stays out of the way.
 *   2. Click  — single-click on the DISK selects the VL (drives the
 *               Inspect field / auto-zoom, exactly like typing it in the
 *               Inspect box); single-click on the VL NAME BOX opens its
 *               Single Line Diagram directly.
 *   3. Dbl-clk — double-click on the disk (or name box) opens the VL's SLD.
 *
 * The disk is interactive across its WHOLE area, even where a branch is
 * drawn on top of it. The flow arrows, branch lines and label connectors
 * take no pointer events at all (`pointer-events: none` in App.css): the
 * pointer lands on the disk beneath, so its cursor, hover and clicks hold
 * under every arrow and the branch tooltip never answers in its place.
 * Should something else still cover the disk and the direct hit-test miss
 * it, we fall back to `elementsFromPoint` and pick the first VL disk / name
 * box in the paint stack under the cursor. This runs only on discrete
 * pointer events (never per frame), so the performance contract below is
 * untouched.
 *
 * Performance contract (the whole point of the delegation design):
 *   - A FIXED handful of listeners on the container, never one-per-node,
 *     so a 5000-VL grid costs the same as a 5-VL grid to wire up.
 *   - NO `mousemove` / per-frame work: the tooltip is positioned once on
 *     `mouseover` and the cursor affordance is a static CSS rule
 *     (`.svg-container .nad-vl-nodes` / `.nad-label-box { cursor: pointer }`
 *     in App.css). The `elementsFromPoint` fallback fires only when the
 *     direct hit-test misses a VL, i.e. on an occluding edge or empty space,
 *     and for a press only once it turns out to be a click: it hit-tests the
 *     whole diagram (~33 ms on the 99k-node European NAD), and most presses
 *     off a disk start a pan.
 *   - Pan/zoom gestures add `.svg-interacting`, which sets
 *     `pointer-events: none` on every SVG child, so none of these
 *     handlers resolve a node mid-gesture — fluidity is untouched. In the
 *     'canvas' pan/zoom mode the drag captures the pointer instead, and the
 *     container carries `data-gesture-proxy` while the proxy covers it.
 *
 * The handlers do NOT call `preventDefault`/`stopPropagation` on
 * `mousedown`, so usePanZoom's panning still starts normally on a drag.
 * A click is told apart from a pan by the pointer travel between
 * mousedown and click (`CLICK_SLOP_PX`, shared with usePanZoom, which starts
 * no gesture for a press that stays within it).
 */

const SVG_TOOLTIP_CLASS = 'cs4g-vl-hover-tooltip';
const HIDE_VL_LABELS_CLASS = 'nad-hide-vl-labels';

/** Single-click is deferred this long so a double-click can pre-empt it.
 *  Mirrors `PIN_SINGLE_CLICK_DELAY_MS` used by the action-overview pins. */
export const VL_SINGLE_CLICK_DELAY_MS = 250;

/**
 * A voltage level a view draws itself over the NAD — the overflow graph's ring
 * and name in the Geo view — says which one in an attribute (its equipment id)
 * and answers as the NAD's own do: a ring like the disk, a name like the name
 * box (one click opens the SLD).
 */
export const VL_DISK_ATTR = 'data-vl-disk';
export const VL_NAME_ATTR = 'data-vl-name';

export interface VlInteractionHandlers {
    /** Single-click on a VL disk — receives the VL equipment id. */
    onSelect?: (vlId: string) => void;
    /** Double-click on a VL disk — receives the VL equipment id. */
    onOpenSld?: (vlId: string) => void;
    /** Resolve a VL id to its human-readable name for the hover tooltip. */
    displayName?: (id: string) => string;
}

const NOOP = () => { /* no diagram / no metadata → nothing to wire */ };

/**
 * A PyPSA-EUR virtual bus (`VL_virtual_relation_…`, `VL_virtual_way_…`): a
 * point on a line — a tap or a junction — not a substation. The backend names
 * it by the substations it ties (`Piquage ECHALAS / RIVIERE (LA) 225kV`,
 * `services/equipment_names.py`).
 */
export const isVirtualBus = (vlId: string): boolean => vlId.includes('virtual_');

/**
 * The VL name boxes of a NAD as the rest of the app reads them. Only
 * substations are labelled: a virtual bus's name box and its connector are
 * hidden (its name shows on hover). Another box takes the voltage level's
 * display name where it differs from what pypowsybl drew — a substation OSM
 * never named, drawn `way_1063748572-225 225kV`, reads `Poste près de BEAUTOR
 * / CAPELLE (LA) 225kV`. One pass over the text nodes, writing only those
 * boxes; idempotent. pypowsybl numbers a box's connector right after it
 * (`nad-text-edges`, id + 1); without it only the box hides.
 *
 * pypowsybl carries the box's id in two shapes: on the `.nad-label-box` div
 * (one root `foreignObject` holding them all, up to 1.14) or on a
 * `foreignObject` of its own around it (`g.nad-text-nodes`, 1.15). Both are
 * found; the latter hides whole.
 */
export const applyVlNameBoxes = (
    root: ParentNode,
    textNodesBySvgId: Map<string, NodeMeta>,
    displayName?: (id: string) => string,
): void => {
    let byId: Map<string, Element> | null = null;
    const find = (id: string): Element | undefined => {
        byId ??= new Map(Array.from(
            root.querySelectorAll('.nad-label-box[id], .nad-text-nodes > foreignObject[id], .nad-text-edges [id]'),
            el => [el.id, el] as const,
        ));
        return byId.get(id);
    };
    textNodesBySvgId.forEach((vl, svgId) => {
        if (isVirtualBus(vl.equipmentId)) {
            for (const el of [find(svgId), find(String(Number(svgId) + 1))]) {
                if (el instanceof HTMLElement || el instanceof SVGElement) el.style.display = 'none';
            }
            return;
        }
        const name = displayName?.(vl.equipmentId);
        if (!name || name === vl.equipmentId) return;
        const found = find(svgId);
        const box = found?.matches('.nad-label-box') ? found : found?.querySelector('.nad-label-box');
        const line = box?.firstElementChild;
        if (line && line.textContent !== name) line.textContent = name;
    });
};

/**
 * Wire hover / click / double-click behaviours onto every voltage-level
 * disk of a NAD container via a single set of delegated listeners.
 *
 * Idempotent by construction when driven from a React effect: the
 * returned teardown removes every listener and the tooltip node, so the
 * next render re-binds cleanly against the fresh metadata index.
 *
 * @returns a teardown function (safe to call even on the no-op path).
 */
export const attachVlInteractions = (
    container: HTMLElement | null,
    metaIndex: MetadataIndex | null,
    handlers: VlInteractionHandlers,
): (() => void) => {
    if (!container || !metaIndex || metaIndex.nodesBySvgId.size === 0) return NOOP;

    const { nodesBySvgId, nodesByEquipmentId } = metaIndex;
    const textNodesBySvgId = metaIndex.textNodesBySvgId ?? new Map<string, NodeMeta>();
    const { onSelect, onOpenSld, displayName } = handlers;
    // Only substations are labelled, by the names every other view reads.
    applyVlNameBoxes(container, textNodesBySvgId, displayName);

    // What a hit resolved to: the VL, and whether it landed on the name box
    // (`viaText`) rather than the disk — the two get different click actions.
    interface Resolved { node: NodeMeta; viaText: boolean; }

    // A ring or a name a view drew itself, by the VL id it carries.
    const resolveDrawn = (el: Element): Resolved | null => {
        const name = el.getAttribute(VL_NAME_ATTR);
        const vlId = name ?? el.getAttribute(VL_DISK_ATTR);
        const node = vlId ? nodesByEquipmentId.get(vlId) : undefined;
        return node ? { node, viaText: name !== null } : null;
    };

    // Climb from the event target to the enclosing VL node group (disk) or VL
    // name box (`nad-label-box`, keyed by its text-node svgId), if any.
    const resolveDirect = (target: EventTarget | null): Resolved | null => {
        let el = target as Element | null;
        while (el && el !== container) {
            const id = el.id;
            if (id) {
                const node = nodesBySvgId.get(id);
                if (node) return { node, viaText: false };
                const textNode = textNodesBySvgId.get(id);
                if (textNode) return { node: textNode, viaText: true };
            }
            const drawn = resolveDrawn(el);
            if (drawn) return drawn;
            el = el.parentElement;
        }
        return null;
    };

    // Resolve a VL under the pointer even when a branch is drawn ON TOP of its
    // disk: the direct hit-test then lands on the edge, so we walk the whole
    // paint stack at (clientX, clientY) and take the first element that resolves
    // to a VL. Only runs when the direct hit misses — never per frame. The
    // container's own document: a tab detached to a popup window lives in
    // another one, whose coordinates the main document knows nothing about.
    const doc = container.ownerDocument;
    const resolveAt = (clientX: number, clientY: number): Resolved | null => {
        if (typeof doc.elementsFromPoint !== 'function') return null;
        for (const el of doc.elementsFromPoint(clientX, clientY)) {
            if (el === container || !container.contains(el)) continue;
            const hit = resolveDirect(el);
            if (hit) return hit;
        }
        return null;
    };
    const resolveDeep = (
        target: EventTarget | null,
        clientX: number,
        clientY: number,
    ): Resolved | null => resolveDirect(target) ?? resolveAt(clientX, clientY);

    const tooltipText = (node: NodeMeta): string => {
        const id = node.equipmentId;
        const friendly = displayName ? displayName(id) : id;
        return friendly && friendly !== id ? `${friendly} (${id})` : id;
    };

    // --- Hover tooltip (created lazily, only when actually needed) ---
    let tooltip: HTMLDivElement | null = null;
    let hoveredSvgId: string | null = null;

    const showTooltip = (node: NodeMeta, clientX: number, clientY: number) => {
        if (!tooltip) {
            const t = doc.createElement('div');
            t.className = SVG_TOOLTIP_CLASS;
            t.dataset.hoverCard = '';
            t.style.position = 'absolute';
            t.style.pointerEvents = 'none';
            t.style.zIndex = '120';
            t.style.padding = '2px 7px';
            t.style.borderRadius = '4px';
            t.style.fontSize = '12px';
            t.style.fontWeight = '600';
            t.style.whiteSpace = 'nowrap';
            t.style.background = colors.surface;
            t.style.color = colors.textPrimary;
            t.style.border = `1px solid ${colors.brand}`;
            t.style.boxShadow = '0 2px 6px rgba(0,0,0,0.2)';
            container.appendChild(t);
            tooltip = t;
        }
        tooltip.textContent = tooltipText(node);
        tooltip.style.display = 'block';
        const rect = container.getBoundingClientRect();
        let x = clientX - rect.left + 12;
        let y = clientY - rect.top + 12;
        // Keep the label inside the (overflow-clipped) container.
        const tw = tooltip.offsetWidth;
        const th = tooltip.offsetHeight;
        if (x + tw > rect.width) x = Math.max(0, rect.width - tw - 4);
        if (y + th > rect.height) y = Math.max(0, clientY - rect.top - th - 12);
        tooltip.style.left = `${x}px`;
        tooltip.style.top = `${y}px`;
    };

    const hideTooltip = () => {
        if (tooltip) tooltip.style.display = 'none';
    };

    // While usePanZoom's canvas proxy covers the diagram ('canvas' mode), the
    // live SVG underneath still sits at the gesture's start viewBox: what it
    // hit-tests is not what the operator sees, so hover and presses are
    // ignored until the gesture settles.
    const proxyUp = () => container.hasAttribute(GESTURE_PROXY_ATTR);

    const onOver = (evt: MouseEvent) => {
        if (proxyUp()) return;
        // The name is already drawn when labels are visible — only surface the
        // tooltip when the static labels are hidden. Gating the (slightly more
        // expensive) `elementsFromPoint` fallback on that keeps hover cheap.
        const labelsHidden = container.classList.contains(HIDE_VL_LABELS_CLASS);
        const res = labelsHidden
            ? resolveDeep(evt.target, evt.clientX, evt.clientY)
            : resolveDirect(evt.target);
        if (!res) return;
        hoveredSvgId = res.node.svgId;
        // A virtual bus has no label on the diagram: its name shows on hover.
        // A name box the view drew itself already says it.
        if (isVirtualBus(res.node.equipmentId) || (labelsHidden && !res.viaText)) {
            showTooltip(res.node, evt.clientX, evt.clientY);
        }
    };

    const onOut = (evt: MouseEvent) => {
        // Ignore transitions that stay inside the same VL group.
        const to = resolveDirect(evt.relatedTarget);
        if (to && to.node.svgId === hoveredSvgId) return;
        hoveredSvgId = null;
        hideTooltip();
    };

    // --- Click vs. double-click (drag-guarded, single-click deferred) ---
    //
    // The VL node is captured on `mousedown`, NOT on `click`. usePanZoom
    // adds `.svg-interacting` (→ `pointer-events: none` on every SVG child)
    // the instant a drag starts — or, in 'canvas' mode, captures the pointer
    // on the container — so by the time `mouseup` fires the disk is
    // transparent and the browser retargets the resulting `click` to the
    // container (the common ancestor of the disk-mousedown and the
    // container-mouseup). Resolving from `click.target` would therefore
    // always miss. The mousedown target is fixed by the browser's hit-test
    // before any handler runs, so that is where we read the node.
    //
    // Only the direct resolve (a walk up from that target) runs on
    // `mousedown`. The paint-stack fallback, for a press off a disk — on an
    // edge drawn over it, or on empty space, where pans start — waits until
    // the press is a click: it is a hit test of the whole diagram, and a
    // press that travels is a pan, which never needs it. Nothing has moved
    // under the press point by then: a click does not start a 'canvas'
    // gesture, and the classic path drops `.svg-interacting` on `mouseup`,
    // before the `click`. (Run on `mousedown`, the fallback found nothing
    // whenever usePanZoom's own `mousedown` handler had already set the
    // class — their order depends on which effect bound last.)
    let downX = 0;
    let downY = 0;
    // The press's VL: resolved, null (none / ignored), or `undefined` while
    // the paint-stack fallback is still owed (run once, by the first of
    // `click` / `dblclick` that needs it).
    let pressed: Resolved | null | undefined = null;
    let clickTimer: ReturnType<typeof setTimeout> | null = null;

    const pressedVl = (): Resolved | null => {
        if (pressed === undefined) pressed = resolveAt(downX, downY);
        return pressed;
    };

    // A name VlLabelLayer draws over the diagram is no hit-test target (it
    // takes no pointer events: a press on one still pans): it is found by
    // position, and what is drawn on top is what is clicked.
    const resolveLabel = (clientX: number, clientY: number): Resolved | null => {
        const vlId = vlLabelAt(container, clientX, clientY);
        const node = vlId ? nodesByEquipmentId.get(vlId) : undefined;
        return node ? { node, viaText: true } : null;
    };

    const onDown = (evt: MouseEvent) => {
        downX = evt.clientX;
        downY = evt.clientY;
        pressed = proxyUp() ? null : resolveLabel(evt.clientX, evt.clientY) ?? resolveDirect(evt.target) ?? undefined;
    };

    const onClick = (evt: MouseEvent) => {
        // A pan (pointer travelled) is not a selection.
        if (Math.hypot(evt.clientX - downX, evt.clientY - downY) > CLICK_SLOP_PX) return;
        const res = pressedVl();
        if (!res) return;
        // Clicking the VL NAME BOX opens its SLD directly — no double-click
        // window to guard (the box carries no competing single-click action).
        if (res.viaText) {
            onOpenSld?.(res.node.equipmentId);
            return;
        }
        // Second click of a double-click — let `dblclick` take over.
        if (clickTimer !== null) return;
        const vlId = res.node.equipmentId;
        clickTimer = setTimeout(() => {
            clickTimer = null;
            onSelect?.(vlId);
        }, VL_SINGLE_CLICK_DELAY_MS);
    };

    const onDblClick = () => {
        if (clickTimer !== null) {
            clearTimeout(clickTimer);
            clickTimer = null;
        }
        const res = pressedVl();
        if (!res) return;
        onOpenSld?.(res.node.equipmentId);
    };

    container.addEventListener('mouseover', onOver);
    container.addEventListener('mouseout', onOut);
    container.addEventListener('mousedown', onDown);
    container.addEventListener('click', onClick);
    container.addEventListener('dblclick', onDblClick);

    return () => {
        if (clickTimer !== null) clearTimeout(clickTimer);
        container.removeEventListener('mouseover', onOver);
        container.removeEventListener('mouseout', onOut);
        container.removeEventListener('mousedown', onDown);
        container.removeEventListener('click', onClick);
        container.removeEventListener('dblclick', onDblClick);
        if (tooltip && tooltip.parentNode) tooltip.parentNode.removeChild(tooltip);
        tooltip = null;
    };
};

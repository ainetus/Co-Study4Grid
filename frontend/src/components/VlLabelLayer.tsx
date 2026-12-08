// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { MetadataIndex } from '../types';
import { applyAffine, type Affine } from '../utils/svg/branchLabels';
import { GESTURE_PROXY_ATTR } from '../utils/svg/canvasProxy';
import { setVlLabelHit, vlLabelAt } from '../utils/svg/vlLabelHits';
import {
    buildVlLabelItems, createNameMeasurer, isLargeNad, layoutVlLabels, readNativeVlNames, vlLabelAtPoint,
    type PlacedVlLabel, type VlLabelItem,
} from '../utils/svg/vlLabels';
import type { VlInRange } from '../utils/voltageFilter';

/** Set on the diagram container while this layer names its voltage levels: App.css then hides pypowsybl's own names. */
export const VL_LABELS_ATTR = 'data-vl-labels';
/** On the name under the pointer (a click opens the voltage level's SLD). */
const HOVER_CLASS = 'vl-label--hover';
const HIDE_VL_LABELS_CLASS = 'nad-hide-vl-labels';

interface VlLabelLayerProps {
    /** The tab's diagram container (MemoizedSvgContainer), whose `<svg>` this layer names. */
    containerRef: RefObject<HTMLDivElement | null>;
    metaIndex: MetadataIndex | null;
    displayName?: (id: string) => string;
    /** Voltage level → nominal voltage (kV): the higher a voltage level, the sooner it is named. */
    nominalVoltages?: Readonly<Record<string, number>>;
    /** The kV filter's test: a voltage level it hides has no name. Null / absent: all shown. */
    voltageFilter?: VlInRange | null;
    /** Branch ids (the contingency, the overloaded lines) whose end voltage levels are named first, in bold. */
    emphasis?: readonly string[];
}

interface ViewState {
    metaIndex: MetadataIndex | null;
    displayName?: (id: string) => string;
    nominalVoltages?: Readonly<Record<string, number>>;
    voltageFilter: VlInRange | null;
    emphasis?: readonly string[];
}

/** What the layout read from the mounted diagram. */
interface Cache {
    svg: SVGSVGElement | null;
    metaIndex: MetadataIndex | null;
    /** The names pypowsybl drew, read once per diagram. */
    native: Map<string, string> | null;
    items: VlLabelItem[];
    itemsOf: unknown[];
}

const isGesture = (container: HTMLElement) =>
    container.classList.contains('svg-interacting') || container.hasAttribute(GESTURE_PROXY_ATTR);

/** A name's text width (CSS px): measured on a canvas in a browser, estimated without one (jsdom). */
const measureName = createNameMeasurer(() => (
    typeof navigator !== 'undefined' && !/jsdom/i.test(navigator.userAgent)
        ? document.createElement('canvas').getContext('2d') : null
));

/** A disk as drawn (large grids boost the disks by a transform: measured on screen), CSS px. */
const diskRadiusPx = (svg: SVGSVGElement): number => {
    const disk = svg.querySelector('.nad-vl-nodes circle');
    return (disk?.getBoundingClientRect().width ?? 0) / 2;
};

/**
 * Readable voltage-level names over a large NAD tab, in CSS px whatever the
 * zoom (utils/svg/vlLabels.ts): pypowsybl's own are user units, ~4 px specks
 * at the zoom where a region is in view. Laid out each time the view settles
 * — hidden during a pan / zoom gesture — by rank, a name that would overlap one
 * placed left out. The layer takes no pointer events (a press on a name still
 * pans, a wheel still zooms): a click on a name is found by position
 * (vlLabelHits.ts) and opens the voltage level's SLD like a name box does.
 * A smaller grid keeps pypowsybl's names, which read at its native zoom.
 */
export default function VlLabelLayer({
    containerRef, metaIndex, displayName, nominalVoltages, voltageFilter = null, emphasis,
}: VlLabelLayerProps) {
    const wrapRef = useRef<HTMLDivElement>(null);
    const [placed, setPlaced] = useState<PlacedVlLabel[]>([]);
    const placedRef = useRef<PlacedVlLabel[]>([]);
    const active = isLargeNad(metaIndex);

    // The callbacks below (timer, observers, pointer) read the latest view from here.
    const latest = useRef<ViewState>({ metaIndex, displayName, nominalVoltages, voltageFilter, emphasis });
    useLayoutEffect(() => {
        latest.current = { metaIndex, displayName, nominalVoltages, voltageFilter, emphasis };
    });
    const cache = useRef<Cache>({ svg: null, metaIndex: null, native: null, items: [], itemsOf: [] });

    const show = useCallback((next: PlacedVlLabel[]) => {
        placedRef.current = next;
        setPlaced(prev => (prev.length === 0 && next.length === 0 ? prev : next));
    }, []);

    const relayout = useCallback(() => {
        const container = containerRef.current;
        const wrap = wrapRef.current;
        if (!container || !wrap) return;
        if (isGesture(container)) {
            wrap.style.visibility = 'hidden';
            setVlLabelHit(container, null);
            return;
        }
        const svg = container.querySelector<SVGSVGElement>(':scope > svg');
        const { metaIndex: meta, displayName: name, nominalVoltages: kv, voltageFilter: inRange, emphasis: emph } = latest.current;
        // Nothing to name: a small grid, no diagram, or the labels switched off (`🏷 VL`).
        if (!svg || !meta || !isLargeNad(meta) || container.classList.contains(HIDE_VL_LABELS_CLASS)) {
            setVlLabelHit(container, null);
            show([]);
            return;
        }
        // A hidden tab (display: none) waits until it shows: the ResizeObserver brings it back.
        const rect = wrap.getBoundingClientRect();
        const ctm = svg.getScreenCTM?.();
        if (!ctm || !(rect.width > 0 && rect.height > 0)) return;
        const started = performance.now();
        const c = cache.current;
        if (c.svg !== svg || c.metaIndex !== meta) Object.assign(c, { svg, metaIndex: meta, native: null, itemsOf: [] });
        const itemsOf = [name, kv, inRange, emph];
        if (itemsOf.some((v, i) => v !== c.itemsOf[i])) {
            c.native ??= readNativeVlNames(svg, meta.textNodesBySvgId);
            c.items = buildVlLabelItems(meta, { displayName: name, nativeNames: c.native, nominalVoltages: kv, emphasis: emph, inRange });
            c.itemsOf = itemsOf;
        }
        // User units → this layer's CSS px.
        const toLayer: Affine = [ctm.a, ctm.b, ctm.c, ctm.d, ctm.e - rect.left, ctm.f - rect.top];
        const next = layoutVlLabels(c.items, {
            width: rect.width, height: rect.height, project: p => applyAffine(toLayer, p),
            diskPx: diskRadiusPx(svg), measure: measureName,
        });
        const ms = performance.now() - started;
        if (ms > 8) console.log(`[PERF] vlLabels:layout: ${ms.toFixed(2)}ms (${c.items.length} voltage levels, ${next.length} named)`);
        show(next);
        wrap.style.visibility = '';
        setVlLabelHit(container, (x, y) => {
            const r = wrap.getBoundingClientRect();
            return vlLabelAtPoint(placedRef.current, x - r.left, y - r.top);
        });
    }, [containerRef, show]);

    // Lay out again once the view settles: a new view or diagram, a new viewBox, the end of a gesture, a resize.
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const schedule = useCallback(() => {
        if (timer.current !== null) return;
        timer.current = setTimeout(() => {
            timer.current = null;
            relayout();
        }, 0);
    }, [relayout]);
    useEffect(() => { schedule(); }, [metaIndex, displayName, nominalVoltages, voltageFilter, emphasis, active, schedule]);

    useEffect(() => {
        const container = containerRef.current;
        const wrap = wrapRef.current;
        if (!container || !wrap || !active) return;
        const View = container.ownerDocument.defaultView ?? window;
        container.setAttribute(VL_LABELS_ATTR, '');
        const onGestureChange = () => {
            if (!isGesture(container)) {
                schedule();
                return;
            }
            wrap.style.visibility = 'hidden';
            setVlLabelHit(container, null);
        };
        // The gesture, and the `🏷 VL` switch (a class of the container).
        const gesture = new View.MutationObserver(onGestureChange);
        gesture.observe(container, { attributes: true, attributeFilter: ['class', GESTURE_PROXY_ATTR] });
        // The `<svg>` is swapped with each diagram: follow its viewBox, whichever is mounted.
        const viewBox = new View.MutationObserver(schedule);
        const watchSvg = () => {
            viewBox.disconnect();
            const svg = container.querySelector(':scope > svg');
            if (svg) viewBox.observe(svg, { attributes: true, attributeFilter: ['viewBox'] });
            schedule();
        };
        const mounted = new View.MutationObserver(watchSvg);
        mounted.observe(container, { childList: true });
        watchSvg();
        const resize = typeof View.ResizeObserver === 'function' ? new View.ResizeObserver(schedule) : null;
        resize?.observe(wrap);
        return () => {
            container.removeAttribute(VL_LABELS_ATTR);
            setVlLabelHit(container, null);
            gesture.disconnect();
            viewBox.disconnect();
            mounted.disconnect();
            resize?.disconnect();
            if (timer.current !== null) {
                clearTimeout(timer.current);
                timer.current = null;
            }
        };
    }, [containerRef, active, schedule]);

    // A name says it can be clicked: the one under the pointer is underlined, in the brand colour. One
    // class on one <text>: the pointer cursor is not an option here — it is inherited, so changing it
    // on the container restyles its whole subtree (~85 ms on the European grid's 104 000 SVG nodes).
    useEffect(() => {
        const container = containerRef.current;
        const wrap = wrapRef.current;
        if (!container || !wrap || !active) return;
        let hovered: Element | null = null;
        const set = (id: string | null) => {
            if ((hovered?.getAttribute('data-vl') ?? null) === id) return;
            hovered?.classList.remove(HOVER_CLASS);
            hovered = id === null ? null : Array.from(wrap.querySelectorAll('text')).find(t => t.getAttribute('data-vl') === id) ?? null;
            hovered?.classList.add(HOVER_CLASS);
        };
        const onMove = (e: MouseEvent) => set(!e.buttons && !isGesture(container) ? vlLabelAt(container, e.clientX, e.clientY) : null);
        const onLeave = () => set(null);
        container.addEventListener('mousemove', onMove, { passive: true });
        container.addEventListener('mouseleave', onLeave);
        return () => {
            container.removeEventListener('mousemove', onMove);
            container.removeEventListener('mouseleave', onLeave);
            set(null);
        };
    }, [containerRef, active]);

    // The names re-render with the layout only.
    const labels = useMemo(() => (
        <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0 }}>
            {placed.map(l => (
                <text key={l.id} data-vl={l.id} className={`vl-label${l.important ? ' vl-label--important' : ''}`}
                    x={l.x.toFixed(1)} y={l.y.toFixed(1)} textAnchor="middle" dominantBaseline="central">{l.text}</text>
            ))}
        </svg>
    ), [placed]);

    if (!active) return null;
    return (
        <div ref={wrapRef} data-testid="vl-label-layer" style={{
            position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 4,
        }}>
            {labels}
        </div>
    );
}

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/**
 * What floats over the diagrams — the table windows (the action card's
 * Table, Manual Selection, Combine Actions) — so a zoom on an element
 * (`useDiagrams.zoomToElement`) lands where the operator can see it, not
 * under them. In the main window's CSS px; each floating window sets its
 * rectangle while it floats and clears it when it closes or moves into a
 * window of its own.
 *
 * And which floating window is in front — a table window or the SLD
 * overlay (a detail often opened from the Table): the last one touched.
 * The table windows float above the diagrams' controls
 * (`FLOATING_Z`, `FRONT_FLOATING_Z` for the one in front); the SLD, at home
 * among them (45), rises above them (`SLD_ABOVE_TABLE_Z`) while it is in
 * front.
 */

export interface ScreenRect { left: number; top: number; right: number; bottom: number }

/** A part of a container, in px from its top-left corner. */
export interface Band { x: number; y: number; w: number; h: number }

/** The SLD overlay's own name in the front order. */
export const SLD = 'sld';

const occluders = new Map<string, ScreenRect>();
let front = '';
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());

/** A floating table window's z-index: above the diagrams' controls (≤ 400)
 *  and the side panels, under the modals (≥ 3000) and the toasts. */
export const FLOATING_Z = 2000;
/** The floating window in front of the others. */
export const FRONT_FLOATING_Z = 2002;
/** The SLD overlay's z-index while it is in front of the table windows. */
export const SLD_ABOVE_TABLE_Z = 2003;

/** The rectangle the floating window `name` covers; null: it does not float. */
export const setDiagramOccluder = (name: string, rect: ScreenRect | null): void => {
    const had = occluders.has(name);
    if (rect) occluders.set(name, rect);
    else occluders.delete(name);
    if (had !== (rect != null)) emit();
};

const area = (r: ScreenRect) => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);

/** What the zoom keeps clear of: the largest floating window. */
export const getDiagramOccluder = (): ScreenRect | null =>
    [...occluders.values()].reduce<ScreenRect | null>((a, b) => (a == null || area(b) > area(a) ? b : a), null);

/** A floating window (or the SLD overlay, `SLD`) was just touched. */
export const bringToFront = (name: string): void => {
    if (front === name) return;
    front = name;
    emit();
};

export const subscribeOcclusion = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

/** The front window's name. (`useSyncExternalStore` snapshot.) */
export const frontWindow = (): string => front;

/** Whether the SLD overlay goes above the table windows: one floats and
 *  the SLD was touched last. (`useSyncExternalStore` snapshot.) */
export const sldAboveTable = (): boolean => occluders.size > 0 && front === SLD;

/** A band narrower than this share of the container is no place to zoom
 *  into: the whole container is used, under the panel or not. */
const MIN_SHARE = 0.25;

/**
 * The largest band of `container` that `cover` leaves visible — the strip
 * above, below, left or right of it — as a part of the container. The
 * whole container when nothing covers it, or when what is left is too
 * thin to show anything.
 */
export const visibleBand = (container: ScreenRect, cover: ScreenRect | null): Band => {
    const w = container.right - container.left;
    const h = container.bottom - container.top;
    const whole: Band = { x: 0, y: 0, w, h };
    if (!cover || w <= 0 || h <= 0) return whole;
    const left = Math.max(container.left, cover.left);
    const right = Math.min(container.right, cover.right);
    const top = Math.max(container.top, cover.top);
    const bottom = Math.min(container.bottom, cover.bottom);
    if (left >= right || top >= bottom) return whole;
    const bands: Band[] = [
        { x: 0, y: 0, w, h: top - container.top },
        { x: 0, y: bottom - container.top, w, h: container.bottom - bottom },
        { x: 0, y: 0, w: left - container.left, h },
        { x: right - container.left, y: 0, w: container.right - right, h },
    ];
    const best = bands.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
    return best.w >= w * MIN_SHARE && best.h >= h * MIN_SHARE ? best : whole;
};

/**
 * The viewBox that shows the box `(cx, cy, bw, bh)` (diagram units),
 * padded by `padding`, centred in the `band` of a `width` × `height`
 * container — the container's aspect ratio, so the SVG maps it 1:1.
 */
export const fitBoxInBand = (
    box: { cx: number; cy: number; bw: number; bh: number },
    width: number, height: number, band: Band, padding: number,
): { x: number; y: number; w: number; h: number } => {
    const scale = Math.min(band.w / (box.bw * padding), band.h / (box.bh * padding));
    const w = width / scale;
    const h = height / scale;
    return {
        x: box.cx - (band.x + band.w / 2) / scale,
        y: box.cy - (band.y + band.h / 2) / scale,
        w,
        h,
    };
};

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, it, expect } from 'vitest';
import type { ContextFiliere, ContextMapData, ContextMapHighlight, ContextMapSite, ContextMapSites } from '../types';
import {
    FIGURE_WIDTH_PT, PROD_REF_MW, RENDER_SIZE,
    arcControl, arrowHead, arrowWidthPt, formatMw, highlightBox, pieSlices, polylineMidpoint, productionMix, ptUnit,
    rampColor, renderScale, separateCoincident, soloFiliere, toggleFiliere, trimmedArc, unitFilieres, visibleSites,
    volumeRadiusPt, type Point,
} from './contextMapGeometry';

const length = (pts: Point[]) =>
    pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);

describe('Carte-Front sizing', () => {
    it('one point is the view width over the 649-pt map axes', () => {
        expect(ptUnit([0, 0, 649, 100])).toBe(1);
        expect(ptUnit([0, 0, 100, 1298])).toBe(1298 / FIGURE_WIDTH_PT);
    });

    it('pie radius: area ∝ MW, clipped between 0.5 and 1.5 inch diameters', () => {
        expect(volumeRadiusPt(PROD_REF_MW)).toBeCloseTo(0.75 * 72);
        expect(volumeRadiusPt(10 * PROD_REF_MW)).toBeCloseTo(0.75 * 72);
        expect(volumeRadiusPt(0)).toBeCloseTo(0.25 * 72);
        expect(volumeRadiusPt(PROD_REF_MW / 4)).toBeCloseTo(0.375 * 72);
        expect(volumeRadiusPt(PROD_REF_MW, PROD_REF_MW, 0.5)).toBeCloseTo(0.375 * 72);
    });

    it('arrow width grows with √(|value| / vmax) from 1.4 to 8.5 pt', () => {
        expect(arrowWidthPt(0, 100)).toBeCloseTo(1.4);
        expect(arrowWidthPt(-100, 100)).toBeCloseTo(8.5);
        expect(arrowWidthPt(25, 100)).toBeCloseTo(1.4 + 7.1 * 0.5);
        expect(arrowWidthPt(10, 0)).toBeCloseTo(1.4);
    });
});

describe('arc3 arrows', () => {
    it('bends a positive rad to the same visual side as matplotlib (SVG y down)', () => {
        // Left → right with rad > 0, matplotlib (y up) puts the control point
        // below the chord: cy = y12 − rad·dx. Below is a LARGER y in SVG.
        const [cx, cy] = arcControl([0, 0], [10, 0], 0.2);
        expect(cx).toBeCloseTo(5);
        expect(cy).toBeCloseTo(2);
        expect(arcControl([0, 0], [10, 0], 0)).toEqual([5, 0]);
    });

    it('trims the curve by the requested lengths at both ends', () => {
        const full = trimmedArc([0, 0], [10, 0], 0, 0, 0)!;
        const cut = trimmedArc([0, 0], [10, 0], 0, 2, 3)!;
        expect(length(full)).toBeCloseTo(10);
        expect(cut[0][0]).toBeCloseTo(2);
        expect(cut[cut.length - 1][0]).toBeCloseTo(7);
        expect(trimmedArc([0, 0], [10, 0], 0, 6, 6)).toBeNull();
    });

    it('finds the point halfway along a polyline, by length', () => {
        // Where a transfer value sits on the country mesh: mid VISIBLE arrow.
        expect(polylineMidpoint([[0, 0], [2, 0], [2, 6]])).toEqual([2, 2]);
        const cut = trimmedArc([0, 0], [10, 0], 0, 1, 5)!;
        expect(polylineMidpoint(cut)[0]).toBeCloseTo(3);
        expect(polylineMidpoint([[4, 4]])).toEqual([4, 4]);
    });

    it('stops the shaft at the head base, the head pointing at the tip', () => {
        const { shaft, head } = arrowHead([[0, 0], [5, 0], [10, 0]], 2, 1);
        expect(shaft[shaft.length - 1][0]).toBeCloseTo(8);
        expect(head[0]).toEqual([10, 0]);
        expect(head[1][0]).toBeCloseTo(8);
        expect(Math.abs(head[1][1] - head[2][1])).toBeCloseTo(2);
    });
});

describe('pies', () => {
    it('slices clockwise from the top, skipping empty types', () => {
        const slices = pieSlices(0, 0, 1, [['nuclear', 50], ['gas', 0], ['hydro', 50]]);
        expect(slices.map(s => s.key)).toEqual(['nuclear', 'hydro']);
        // The first half ends at the bottom (x≈0, y≈1): clockwise from the top.
        expect(slices[0].d).toMatch(/^M0,0L0,-1A1,1 0 0 1 /);
        expect(slices[0].d).toMatch(/,1Z$/);
    });

    it('a single type is a full circle', () => {
        expect(pieSlices(0, 0, 1, [['solar', 10]])).toEqual([{ key: 'solar', d: '', full: true }]);
        expect(pieSlices(0, 0, 1, [['solar', 0]])).toEqual([]);
    });
});

describe('mix and nuclear levels', () => {
    it('sums the national mix over the pies, not the neighbour badges, largest first', () => {
        const zone = (kind: string, production: Record<string, number>) => ({ kind, production });
        const data = { zones: [
            zone('region', { nuclear: 100, wind: 10 }),
            zone('region', { nuclear: 50, hydro: 30 }),
            zone('neighbor', { gas: 999 }),
        ] } as unknown as ContextMapData;
        expect(productionMix(data)).toEqual([
            { filiere: 'nuclear', mw: 150 }, { filiere: 'hydro', mw: 30 }, { filiere: 'wind', mw: 10 },
        ]);
    });

    it('ramps a unit colour from Pmin to Pmax through the middle stop', () => {
        const stops = ['#000000', '#808080', '#ffffff'] as const;
        expect(rampColor(stops, 0)).toBe('rgb(0, 0, 0)');
        expect(rampColor(stops, 0.5)).toBe('rgb(128, 128, 128)');
        expect(rampColor(stops, 1)).toBe('rgb(255, 255, 255)');
        expect(rampColor(stops, 7)).toBe('rgb(255, 255, 255)');
    });
});

describe('labels and highlights', () => {
    it('formats MW with thousands separators, unsigned', () => {
        expect(formatMw(12345.6)).toBe('12 346 MW');
        expect(formatMw(-980)).toBe('980 MW');
    });

    it('frames every highlighted element, falling back on zone positions', () => {
        const data = { bounds: [0, 0, 10, 5] } as unknown as ContextMapData;
        const k = renderScale(data.bounds);
        expect(k).toBe(RENDER_SIZE / 10);
        const hl = (points: [number, number][] | null, zone_points: [number, number][]): ContextMapHighlight => ({
            role: 'overload',
            element: { id: 'x', name: 'x', kind: 'branch', zones: ['A'], points, zone_points },
        });
        const box = highlightBox(data, [hl([[1, 1], [2, 3]], []), hl(null, [[4, 2]])]);
        expect(box).toEqual({ x: 1 * k, y: 1 * k, w: 3 * k, h: 2 * k });
        expect(highlightBox(data, [])).toBeNull();
    });
});

describe('separateCoincident — twin lines pulled apart', () => {
    const A: Point = [0, 0];
    const B: Point = [100, 0];

    it('a contingency and its overload on a twin circuit become a lens, both visible', () => {
        // Same substations, the overload's line digitised the other way round.
        const [cont, over] = separateCoincident([[A, B], [[100.5, 0.4], [0.3, -0.2]]], 2, 6);
        // Each keeps its own end points…
        expect(cont!.points[0]).toEqual(A);
        expect(cont!.points[3]).toEqual(B);
        expect(over!.points[0]).toEqual([100.5, 0.4]);
        expect(over!.points[3]).toEqual([0.3, -0.2]);
        // The sides point away from each other — where each one's label goes.
        expect(cont!.side![1] * over!.side![1]).toBeLessThan(0);
        expect(Math.sign(over!.side![1])).toBe(Math.sign(over!.points[1][1] - cont!.points[1][1]));
    });

    it('twin lines run parallel, `gap` apart, between their shared ends', () => {
        const [one, two] = separateCoincident([[A, B], [B, A]], 2, 6);
        expect(Math.abs(one!.points[1][1] - two!.points[2][1])).toBeCloseTo(6);
        expect(one!.points[2][1]).toBeCloseTo(one!.points[1][1]);
        expect(two!.points[2][1]).toBeCloseTo(two!.points[1][1]);
        expect(two!.points[0]).toEqual(B);
        expect(two!.points[3]).toEqual(A);
    });

    it('the first-listed line keeps the middle of an odd group', () => {
        const [first, second, third] = separateCoincident([[A, B], [A, B], [B, A]], 2, 6);
        expect(first!.side).toBeNull();
        expect(first!.points[1][1]).toBeCloseTo(0);
        expect(Math.abs(second!.points[1][1])).toBeCloseTo(6);
        expect(third!.points[1][1]).toBeCloseTo(-second!.points[1][1]);
    });

    it('leaves alone lines that do not coincide, and shapes that are not segments', () => {
        const C: Point = [0, 50];
        const out = separateCoincident([[A, B], [A, C], [[10, 10]], null], 2, 6);
        expect(out[0]).toEqual({ points: [A, B], side: null });
        expect(out[1]).toEqual({ points: [A, C], side: null });
        expect(out[2]).toBeNull();
        expect(out[3]).toBeNull();
    });
});

describe('the legend\'s filter on the units, by type', () => {
    const site = (id: string, filiere: ContextFiliere): ContextMapSite => ({
        id, name: id, filiere, x: 1, y: -45, r: 0.1, units: 1, running: 1, production: 50, capacity: 250, capacity_source: 'pmax',
    });
    const sites: ContextMapSites = {
        min_mw: 200, total: 3,
        plants: [site('a|wind', 'wind'), site('b|gas', 'gas'), site('c|wind', 'wind')],
        units: ['a|wind', 'b|gas', 'c|wind'].map(plant => ({
            id: `${plant}#1`, plant, x: 1, y: -45, running: true, p: 50, pmax: 250, level: 0.2,
        })),
    };
    const nuclear = { plants: [], units: [{ id: 'U1', plant: 'Bugey', x: 1, y: -45, running: true, p: 900, pmax: 900, level: 1 }] };
    const data = (over: Partial<ContextMapData> = {}) => ({ zones: [], ...over }) as unknown as ContextMapData;

    it('can filter the types that have units on the map: nuclear plants and production sites', () => {
        expect(unitFilieres(data({ nuclear }), sites)).toEqual(new Set(['nuclear', 'wind', 'gas']));
        expect(unitFilieres(data(), sites)).toEqual(new Set(['wind', 'gas']));
        expect(unitFilieres(data({ nuclear }), null)).toEqual(new Set(['nuclear']));
        expect(unitFilieres(data({ nuclear: { plants: [], units: [] } }), null).size).toBe(0);
    });

    it('draws the sites and the dots of the types not hidden', () => {
        const shown = visibleSites(sites, new Set<ContextFiliere>(['wind']))!;
        expect(shown.plants.map(p => p.id)).toEqual(['b|gas']);
        expect(shown.units.map(u => u.plant)).toEqual(['b|gas']);
        // What the drawing says of itself is the sites'.
        expect(shown.min_mw).toBe(200);
        expect(shown.total).toBe(3);
    });

    it('hands back the very same sites while nothing is hidden (nothing to redraw)', () => {
        expect(visibleSites(sites, new Set())).toBe(sites);
        expect(visibleSites(null, new Set<ContextFiliere>(['wind']))).toBeNull();
    });

    it('a click hides a type, or shows it again, without touching the set it was given', () => {
        const none = new Set<ContextFiliere>();
        const hidden = toggleFiliere(none, 'wind');
        expect(hidden).toEqual(new Set(['wind']));
        expect(none.size).toBe(0);
        expect(toggleFiliere(hidden, 'gas')).toEqual(new Set(['wind', 'gas']));
        expect(toggleFiliere(hidden, 'wind').size).toBe(0);
    });

    it('a double-click leaves one type shown among all the others hidden', () => {
        const all: ContextFiliere[] = ['nuclear', 'wind', 'gas'];
        expect(soloFiliere(new Set(), 'wind', all)).toEqual(new Set(['nuclear', 'gas']));
        // Whatever was hidden before: the double-clicked type is the one left.
        expect(soloFiliere(new Set<ContextFiliere>(['wind', 'gas']), 'wind', all)).toEqual(new Set(['nuclear', 'gas']));
        expect(soloFiliere(new Set<ContextFiliere>(['wind']), 'gas', all)).toEqual(new Set(['nuclear', 'wind']));
    });

    it('a double-click on the only type shown brings every type back', () => {
        const all: ContextFiliere[] = ['nuclear', 'wind', 'gas'];
        expect(soloFiliere(new Set<ContextFiliere>(['nuclear', 'gas']), 'wind', all).size).toBe(0);
        // A type hidden by an earlier study, no longer on the map, does not count against it.
        expect(soloFiliere(new Set<ContextFiliere>(['nuclear', 'gas', 'coal']), 'wind', all).size).toBe(0);
    });
});

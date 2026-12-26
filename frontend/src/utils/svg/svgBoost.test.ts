// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import { boostFragment, boostSvgForLargeGrid, boostSvgToElement, contentExtent, parseViewBox, processSvg } from './svgBoost';

describe('boostSvgForLargeGrid', () => {
    const stableSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><circle cx="10" cy="10" r="5"/></svg>';

    it('returns the input unchanged when viewBox is null', () => {
        expect(boostSvgForLargeGrid(stableSvg, null, 1000)).toBe(stableSvg);
    });

    it('returns the input unchanged for small grids (<500 VLs)', () => {
        const vb = { x: 0, y: 0, w: 20000, h: 20000 };
        expect(boostSvgForLargeGrid(stableSvg, vb, 100)).toBe(stableSvg);
    });

    it('returns the input unchanged when diagram size ratio is under threshold', () => {
        // ratio = 1000/1250 ≈ 0.8, below BOOST_THRESHOLD=3.
        const vb = { x: 0, y: 0, w: 1000, h: 1000 };
        expect(boostSvgForLargeGrid(stableSvg, vb, 1000)).toBe(stableSvg);
    });

    it('applies the same scale factor to circle parents and edge-info groups', () => {
        // Invariant: pypowsybl nodes (geometric r) and flow indicator
        // groups (translate + scale) must rescale by the SAME factor so
        // a node's label sits proportionally next to its circle. fr225_400-
        // sized fixture so the formula runs in a real-shape regime.
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1400000 1390000">'
            + '<g><circle cx="10" cy="10" r="5"/></g>'
            + '<g class="nad-edge-infos"><g transform="translate(50,50)"/></g></svg>';
        const vb = { x: 0, y: 0, w: 1_400_000, h: 1_390_000 };
        const out = boostSvgForLargeGrid(svg, vb, 1196);
        expect(out).not.toBe(svg);
        expect(out).toMatch(/translate\(10,10\) scale\(59\.68\) translate\(-10,-10\)/);
        expect(out).toMatch(/translate\(50,50\) scale\(59\.68\)/);
    });

    it('de-clutters overlapping flow values by sliding them apart along the edge', () => {
        // Two flow-value groups overprint near one substation node (to their
        // left). Section 6 should slide them apart along their edge tangent
        // (oriented away from the node) so both stay visible. European-scale
        // viewBox so the boost (and thus the de-clutter) actually engages.
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4400000 3470000">'
            + '<g class="nad-vl-nodes"><g transform="translate(0,1000)"><circle cx="0" cy="0" r="27.5"/></g></g>'
            + '<g class="nad-edge-infos">'
            + '<g transform="translate(1000,1000)"><path transform="rotate(0)" class="nad-arrow-in" d="M0,0"/><text class="nad-active">5</text></g>'
            + '<g transform="translate(1300,1000)"><path transform="rotate(0)" class="nad-arrow-in" d="M0,0"/><text class="nad-active">5</text></g>'
            + '</g></svg>';
        const vb = { x: 0, y: 0, w: 4_400_000, h: 3_470_000 };
        const out = boostSvgForLargeGrid(svg, vb, 5247);
        // Pull the edge-info group x-translations from the output (the node
        // group's outer translate is at x=0, so > 10 filters to the two values).
        const xs: number[] = [];
        for (const m of out.matchAll(/translate\(\s*([0-9.eE+-]+)\s*,\s*1000(?:\.0+)?\s*\)/g)) {
            const x = parseFloat(m[1]);
            if (isFinite(x) && x > 10) xs.push(x);
        }
        expect(xs.length).toBe(2);
        const [a, b] = xs.sort((p, q) => p - q);
        // They started 300 apart and must end up well separated, away from the node.
        expect(b - a).toBeGreaterThan(1500);
        expect(a).toBeGreaterThan(0); // never slid back past the node at x=0
    });

    it('preserves the PyPSA-EUR fr225_400 calibration (low density, viewBox ~1.4 M)', () => {
        // 1196 VLs on a 1.4 M × 1.39 M layout matches the operator-
        // confirmed nodeBoost ≈ 60 from iteration 2 (density penalty
        // ≈ 1 because density ≈ reference). Regression guard on the
        // density formula: anyone who lowers VL_DENSITY_REFERENCE would
        // trip this.
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1400000 1390000">'
            + '<g><circle cx="0" cy="0" r="27.5"/></g></svg>';
        const vb = { x: 0, y: 0, w: 1_400_000, h: 1_390_000 };
        const out = boostSvgForLargeGrid(svg, vb, 1196);
        expect(out).toMatch(/scale\(59\.68\)/);
    });

    it('clamps the continent-scale European layout to the 60× ceiling (viewBox ~4.4 M)', () => {
        // 5247 VLs on a 4.4 M × 3.47 M layout: density penalty clamped
        // at 1, so the raw viewBox-driven boost is (boost − 1.5) × 10/3
        // + 1 ≈ 110. That blew the r=27.5 circles up to a ~6 040-unit
        // diameter — wider than the median substation spacing, merging
        // adjacent stations and the two voltage levels of one station.
        // The 60× ceiling (= the largest boost confirmed legible, on
        // fr225_400) halves them to a ~3 280-unit diameter.
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4400000 3470000">'
            + '<g><circle cx="0" cy="0" r="27.5"/></g></svg>';
        const vb = { x: 0, y: 0, w: 4_400_000, h: 3_470_000 };
        const out = boostSvgForLargeGrid(svg, vb, 5247);
        expect(out).toMatch(/scale\(60\.00\)/);
    });

    it('shrinks nodes on the dense bare_env operator-reference layout (same span as fr225_400 but ~15× more VLs)', () => {
        // 18141 VLs on a 1.64 M × 1.39 M layout — same scale as
        // fr225_400 but the density-suppression kicks in (~13× denser →
        // sqrt(13) ≈ 3.6× shrink). nodeBoost ≈ 18. Without this
        // density compensation the operator's bare_env layout would
        // render as a blob (r/median-NN > 100 %).
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1640000 1390000">'
            + '<g><circle cx="0" cy="0" r="27.5"/></g></svg>';
        const vb = { x: 0, y: 0, w: 1_640_000, h: 1_390_000 };
        const out = boostSvgForLargeGrid(svg, vb, 18141);
        expect(out).toMatch(/scale\(18\.04\)/);
    });

    it('falls back to native rendering (nodeBoost = 1) on a small grid just past the threshold', () => {
        // viewBox 5000 + vlCount 1000: viewBox is just past the boost
        // threshold but density is wildly high (~67 K × reference), so
        // both the OFFSET and the density penalty drag nodeBoost below
        // the FLOOR. Result: native pypowsybl rendering.
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5000 5000">'
            + '<g><circle cx="0" cy="0" r="27.5"/></g></svg>';
        const vb = { x: 0, y: 0, w: 5000, h: 5000 };
        const out = boostSvgForLargeGrid(svg, vb, 1000);
        expect(out).toMatch(/scale\(1\.00\)/);
    });

    it('falls back to native rendering on a dense small viewBox (operator-reported "bare_env blob" regression guard)', () => {
        // viewBox 20000 + vlCount 1000: pre-density formula gave
        // nodeBoost = 3.70 (1.7 % of viewBox per circle — blob). The
        // density penalty drops it back to the floor.
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20000 20000">'
            + '<g><circle cx="0" cy="0" r="27.5"/></g></svg>';
        const vb = { x: 0, y: 0, w: 20000, h: 20000 };
        const out = boostSvgForLargeGrid(svg, vb, 1000);
        expect(out).toMatch(/scale\(1\.00\)/);
    });

    it('caps the node boost at the 60× ceiling on enormous sparse grids', () => {
        // viewBox 100M + vlCount 1000: density = 1e-7 → way below REF
        // → no density penalty → boost growth uncapped → ceiling kicks
        // in at 60.
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100000000 100000000">'
            + '<g><circle cx="0" cy="0" r="27.5"/></g></svg>';
        const vb = { x: 0, y: 0, w: 100_000_000, h: 100_000_000 };
        const out = boostSvgForLargeGrid(svg, vb, 1000);
        expect(out).toMatch(/scale\(60\.00\)/);
    });

    it('density-suppress only kicks in above the reference (sparser grids pass through)', () => {
        // Companion to the European test: an extremely sparse layout
        // (1196 VLs spread over 4 M × 4 M ≈ 1/13 × fr225_400 density)
        // produces densitySuppress = 1 (clamped to ≥ 1) so the formula
        // reduces to the OFFSET-shape alone. Guards against a
        // future refactor that accidentally inverts the max(1, …).
        // Kept below the 60× ceiling (viewBox 1.2 M, 600 VLs) so the
        // density-suppress passthrough is observable rather than masked
        // by the clamp.
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200000 1200000">'
            + '<g><circle cx="0" cy="0" r="27.5"/></g></svg>';
        const vb = { x: 0, y: 0, w: 1_200_000, h: 1_200_000 };
        const out = boostSvgForLargeGrid(svg, vb, 600);
        // boost = sqrt(960/3) ≈ 17.89; rawBoost = (17.89 − 1.5) × 10/3 + 1 ≈ 55.63;
        // density 4.17e-10 < REF → suppress = 1 → passes through (< 60 ceiling).
        expect(out).toMatch(/scale\(55\.63\)/);
    });

    it('does NOT touch branch polylines in boost mode (line-extend / kink-drop / indicator-projection are shrink-only)', () => {
        // viewBox 5000 + vlCount 1000 → small viewBox AND high density,
        // both pressure the formula toward the FLOOR = 1 (native
        // pypowsybl rendering). With FLOOR = 1 the SHRINK_BAND_AID
        // gate is never tripped — line-extension, kink-drop, and
        // indicator-projection passes (designed for the old shrink
        // regime, nodeBoost < 1) stay off, and the pypowsybl-emitted
        // geometry is preserved verbatim.
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5000 5000">'
            + '<g class="nad-vl-nodes">'
            + '  <g transform="translate(0,0)" id="0">'
            + '    <circle r="27.5" class="nad-busnode"/>'
            + '  </g>'
            + '</g>'
            + '<g class="nad-branch-edges">'
            + '  <g id="b1">'
            + '    <polyline class="nad-edge-path" points="27.50,0.00 60.00,30.00 200.00,100.00"/>'
            + '  </g>'
            + '</g>'
            + '<g class="nad-edge-infos">'
            + '  <g id="info1" transform="translate(60,30)"><text>42</text></g>'
            + '</g></svg>';
        const vb = { x: 0, y: 0, w: 5000, h: 5000 };
        const out = boostSvgForLargeGrid(svg, vb, 1000);
        // Polyline points unchanged — all three vertices survive verbatim.
        expect(out).toMatch(/points="27\.50,0\.00 60\.00,30\.00 200\.00,100\.00"/);
        // Flow-indicator translate also unchanged (still 60,30) — but the
        // group now carries the gained boost scale appended by section 3.
        // viewBox 5000 → nodeBoost floored at 1 → scale(1.00).
        expect(out).toMatch(/translate\(60,30\) scale\(1\.00\)/);
    });
});

describe('boostFragment', () => {
    // A substation, a transformer and a flow, as pypowsybl draws them.
    const PIECES = [
        '<g id="vl" transform="translate(500,600)"><circle r="27.5"/><path d="M0 0"/></g>',
        '<g id="trafo"><polyline points="0,0 1,1"/><g><circle cx="10" cy="20" r="20"/><circle cx="30" cy="20" r="20"/></g></g>',
        '<g id="info" transform="translate(50,50)"><path d="M-10 10 H10 L0 -10z"/><text>5</text></g>',
    ];
    const nad = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1400000 1390000"><g class="nad-vl-nodes">${PIECES[0]}</g>`
        + `<g class="nad-branch-edges">${PIECES[1]}</g><g class="nad-edge-infos">${PIECES[2]}</g></svg>`;
    const piece = (svg: string) =>
        new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${svg}</svg>`, 'image/svg+xml')
            .documentElement.firstElementChild!;

    it('draws a piece as the boost of the whole diagram does', () => {
        const boosted = boostSvgToElement(nad, { x: 0, y: 0, w: 1_400_000, h: 1_390_000 }, 1196)!;
        PIECES.forEach(svg => {
            const fragment = piece(svg);
            boostFragment(boosted, fragment, fragment.id === 'info');
            expect(fragment.outerHTML).toBe(boosted.querySelector(`#${fragment.id}`)!.outerHTML);
            expect(fragment.outerHTML).toContain('scale(');
        });
    });

    it('leaves it as it is for a diagram that was not boosted', () => {
        const plain = boostSvgToElement(nad, { x: 0, y: 0, w: 1_400_000, h: 1_390_000 }, 100)!;
        const fragment = piece(PIECES[0]);
        boostFragment(plain, fragment);
        expect(fragment.getAttribute('transform')).toBe('translate(500,600)');
    });
});

describe('processSvg', () => {
    it('parses a well-formed viewBox', () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 20 300 400"/>';
        const { viewBox } = processSvg(svg, 100);
        expect(viewBox).toEqual({ x: 10, y: 20, w: 300, h: 400 });
    });

    it('returns a null viewBox when the attribute is missing', () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
        const { viewBox, svg: out } = processSvg(svg, 100);
        expect(viewBox).toBeNull();
        // D6: a well-formed SVG comes back as a live element (adopted
        // directly), not a re-serialized string. The element preserves the
        // <svg> root even without a viewBox.
        expect(typeof out).not.toBe('string');
        expect((out as SVGSVGElement).nodeName.toLowerCase()).toBe('svg');
    });

    it('accepts a comma-separated viewBox', () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0,0,100,100"/>';
        const { viewBox } = processSvg(svg, 100);
        expect(viewBox).toEqual({ x: 0, y: 0, w: 100, h: 100 });
    });
});

// pypowsybl writes `viewBox="NaN NaN NaN NaN"` (and NaN width / height) once a
// voltage level has no position — e.g. one the fixed layout misses. The
// backend repairs the root; these guards keep the frontend finite regardless.
describe('non-finite root viewBox', () => {
    const vlNode = (x: string, y: string) => `<g transform="translate(${x},${y})"><circle r="27.5"/></g>`;
    const nanRoot = (nodes: string, extra = '') =>
        '<svg xmlns="http://www.w3.org/2000/svg" width="NaN" height="NaN" viewBox="NaN NaN NaN NaN">'
        + `${extra}<g class="nad-vl-nodes">${nodes}</g></svg>`;

    it('parseViewBox rejects NaN / Infinity fields and non-positive sizes', () => {
        expect(parseViewBox('<svg viewBox="NaN NaN NaN NaN"/>')).toBeNull();
        expect(parseViewBox('<svg viewBox="0 0 Infinity 10"/>')).toBeNull();
        expect(parseViewBox('<svg viewBox="0 0 0 10"/>')).toBeNull();
        expect(parseViewBox('<svg viewBox="0 0 -5 10"/>')).toBeNull();
        expect(parseViewBox('<svg viewBox=" 1, 2, 3, 4 "/>')).toEqual({ x: 1, y: 2, w: 3, h: 4 });
    });

    it('contentExtent bounds the finite voltage-level nodes, padded', () => {
        const el = new DOMParser().parseFromString(
            nanRoot(vlNode('100', '200') + vlNode('1100', '700') + vlNode('NaN', 'NaN')),
            'image/svg+xml',
        ).documentElement as unknown as SVGSVGElement;
        expect(contentExtent(el)).toEqual({ x: -100, y: 0, w: 1400, h: 900 });
    });

    it('contentExtent is null without a positioned node', () => {
        const el = new DOMParser().parseFromString(nanRoot(vlNode('NaN', 'NaN')), 'image/svg+xml')
            .documentElement as unknown as SVGSVGElement;
        expect(contentExtent(el)).toBeNull();
    });

    it('processSvg falls back to the content extent and writes it on the root', () => {
        const { viewBox, svg: out } = processSvg(nanRoot(vlNode('100', '200') + vlNode('1100', '700')), 100);
        expect(viewBox).toEqual({ x: -100, y: 0, w: 1400, h: 900 });
        const el = out as SVGSVGElement;
        expect(el.getAttribute('viewBox')).toBe('-100 0 1400 900');
        // NaN width / height are dropped: the container CSS sizes the diagram.
        expect(el.hasAttribute('width')).toBe(false);
        expect(el.hasAttribute('height')).toBe(false);
    });

    it('processSvg boosts a large grid from the fallback extent, never with NaN', () => {
        // fr225_400-sized extent: without the fallback the boost computed a
        // NaN diagram size, no node boost and a `NaNpx` VL font.
        const style = '<style>.nad-text-nodes {font: 25px serif}</style>';
        const { viewBox, svg: out } = processSvg(
            nanRoot(vlNode('0', '0') + vlNode('1400000', '1390000'), style), 1196,
        );
        expect(viewBox!.w).toBe(1_400_400);
        const serialized = new XMLSerializer().serializeToString(out as SVGSVGElement);
        expect(serialized).not.toContain('NaN');
        expect(serialized).toMatch(/font: \d+px serif/);
        expect(serialized).toMatch(/scale\(\d+\.\d+\)/);
    });

    it('the boost leaves the diagram alone when handed a NaN viewBox', () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1">'
            + '<style>.nad-text-nodes {font: 25px serif}</style><g><circle cx="1" cy="1" r="5"/></g></svg>';
        const nanVb = { x: NaN, y: NaN, w: NaN, h: NaN };
        expect(boostSvgForLargeGrid(svg, nanVb, 1000)).toBe(svg);
        const el = boostSvgToElement(svg, nanVb, 1000)!;
        expect(new XMLSerializer().serializeToString(el)).not.toContain('NaN');
    });
});

// D6 — the SVG element-adoption pipeline. processSvg / boostSvgToElement
// hand ingestion a live SVGSVGElement so MemoizedSvgContainer adopts it via
// replaceChildren instead of re-parsing a serialized string.
describe('SVG element-adoption pipeline (D6)', () => {
    it('processSvg returns a live SVGSVGElement for a well-formed SVG', () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="x"/></svg>';
        const { svg: out } = processSvg(svg, 100);
        expect(typeof out).not.toBe('string');
        const el = out as SVGSVGElement;
        expect(el.nodeName.toLowerCase()).toBe('svg');
        // Content is preserved on the parsed element.
        expect(el.querySelector('#x')).not.toBeNull();
    });

    it('processSvg falls back to the raw string on a parse error', () => {
        // A non-SVG / malformed root can\'t be adopted — keep the string so
        // MemoizedSvgContainer\'s innerHTML path still renders it.
        const notSvg = '<div>not an svg</div>';
        const { svg: out } = processSvg(notSvg, 100);
        expect(out).toBe(notSvg);
    });

    it('boostSvgToElement returns the parsed element unmutated for small grids', () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="keep"/></svg>';
        const el = boostSvgToElement(svg, { x: 0, y: 0, w: 100, h: 100 }, 100);
        expect(el).not.toBeNull();
        expect(el!.nodeName.toLowerCase()).toBe('svg');
        expect(el!.querySelector('#keep')).not.toBeNull();
    });

    it('boostSvgToElement returns null on a parse error', () => {
        expect(boostSvgToElement('<div>nope</div>', null, 100)).toBeNull();
    });

    it('boostSvgForLargeGrid string wrapper still returns the input unchanged when boost is skipped', () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"/>';
        // vlCount below the 500 floor → pass-through, byte-identical.
        expect(boostSvgForLargeGrid(svg, { x: 0, y: 0, w: 100, h: 100 }, 100)).toBe(svg);
    });
});

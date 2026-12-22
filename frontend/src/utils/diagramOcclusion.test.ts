// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, expect, it } from 'vitest';
import { SLD, bringToFront, fitBoxInBand, frontWindow, getDiagramOccluder, setDiagramOccluder, sldAboveTable, subscribeOcclusion, visibleBand } from './diagramOcclusion';

const DIAGRAM = { left: 400, top: 100, right: 1600, bottom: 900 }; // 1200 × 800

describe('visibleBand', () => {
    it('is the whole diagram when nothing covers it', () => {
        expect(visibleBand(DIAGRAM, null)).toEqual({ x: 0, y: 0, w: 1200, h: 800 });
        expect(visibleBand(DIAGRAM, { left: 0, top: 0, right: 300, bottom: 900 })).toEqual({ x: 0, y: 0, w: 1200, h: 800 });
    });

    it('is the strip above a panel along the bottom', () => {
        expect(visibleBand(DIAGRAM, { left: 410, top: 500, right: 1590, bottom: 890 })).toEqual({ x: 0, y: 0, w: 1200, h: 400 });
    });

    it('is the strip below a panel moved to the top, or beside a narrow one', () => {
        expect(visibleBand(DIAGRAM, { left: 300, top: 0, right: 1700, bottom: 300 })).toEqual({ x: 0, y: 200, w: 1200, h: 600 });
        expect(visibleBand(DIAGRAM, { left: 1100, top: 50, right: 1700, bottom: 950 })).toEqual({ x: 0, y: 0, w: 700, h: 800 });
    });

    it('falls back on the whole diagram when the panel leaves too little', () => {
        expect(visibleBand(DIAGRAM, { left: 380, top: 150, right: 1620, bottom: 880 })).toEqual({ x: 0, y: 0, w: 1200, h: 800 });
    });
});

describe('fitBoxInBand', () => {
    const box = { cx: 5000, cy: 3000, bw: 100, bh: 100 };

    it('centres the padded box in the whole container as the zoom always did', () => {
        const vb = fitBoxInBand(box, 1200, 800, { x: 0, y: 0, w: 1200, h: 800 }, 2);
        // 200 × 200 units in 800 px of height: 4 px a unit.
        expect(vb).toEqual({ x: 5000 - 150, y: 3000 - 100, w: 300, h: 200 });
    });

    it('centres it in the band the panel leaves, the container\'s aspect kept', () => {
        const vb = fitBoxInBand(box, 1200, 800, { x: 0, y: 0, w: 1200, h: 400 }, 2);
        // 200 units in 400 px: 2 px a unit — the box centre at the band's centre (200 px down).
        expect(vb.w / vb.h).toBeCloseTo(1.5);
        expect(vb).toEqual({ x: 5000 - 300, y: 3000 - 100, w: 600, h: 400 });
    });
});

describe('the floating windows', () => {
    it('keeps the zoom clear of the largest one floating', () => {
        setDiagramOccluder('a', { left: 0, top: 0, right: 100, bottom: 100 });
        setDiagramOccluder('b', { left: 0, top: 0, right: 300, bottom: 300 });
        expect(getDiagramOccluder()).toEqual({ left: 0, top: 0, right: 300, bottom: 300 });
        setDiagramOccluder('b', null);
        expect(getDiagramOccluder()).toEqual({ left: 0, top: 0, right: 100, bottom: 100 });
        setDiagramOccluder('a', null);
        expect(getDiagramOccluder()).toBeNull();
    });

    it('puts the SLD above them once touched last, and a window back in front once touched', () => {
        const heard: number[] = [];
        const unsubscribe = subscribeOcclusion(() => heard.push(1));
        bringToFront(SLD);
        expect(sldAboveTable()).toBe(false); // nothing floating
        setDiagramOccluder('table', { left: 0, top: 500, right: 1000, bottom: 900 });
        expect(sldAboveTable()).toBe(true);
        bringToFront('table');
        expect(sldAboveTable()).toBe(false);
        expect(frontWindow()).toBe('table');
        // Moving a window (a new rectangle) does not notify: nothing changed for the others.
        const count = heard.length;
        setDiagramOccluder('table', { left: 0, top: 400, right: 1000, bottom: 800 });
        expect(heard).toHaveLength(count);
        setDiagramOccluder('table', null);
        unsubscribe();
    });
});

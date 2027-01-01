// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { beforeEach, describe, expect, it } from 'vitest';
import { passThrough, PointerWay, wayTo } from './pointerWay';

const START = Date.parse('2027-01-11T09:12:51.100Z');
const goes = (after: number, x: number, { window = 'main', elsewhere = false } = {}) =>
    passThrough({ time: START + after, window, at: [x, 20.5] }, elsewhere);
const turns = (after: number, down: number, aside = 0) =>
    passThrough({ time: START + after, window: 'main', at: [1, 20.5], turns: [down], aside }, false);

describe('pointerWay', () => {
    beforeEach(() => { wayTo('main'); });

    it('is noted every 100 ms while the pointer moves, and where it ends', () => {
        for (let after = 0; after <= 250; after += 10) goes(after, after);
        expect(wayTo('main')).toEqual({ way: '2027-01-11T09:12:51.100Z 0,20.5 +100 100,20.5 +100 200,20.5 +50 250,20.5' });
    });

    it('says where the pointer had stopped, and for how long', () => {
        goes(0, 0);
        goes(40, 12);
        goes(560, 13);
        expect(wayTo('main').way).toBe('2027-01-11T09:12:51.100Z 0,20.5 +40 12,20.5 +520 13,20.5');
    });

    it('notes at once what the pointer comes to', () => {
        goes(0, 0);
        goes(10, 5);
        goes(20, 9, { elsewhere: true });
        goes(30, 14);
        expect(wayTo('main').way).toBe('2027-01-11T09:12:51.100Z 0,20.5 +20 9,20.5 +10 14,20.5');
    });

    it('says when the wheel turned there, and by how much each time', () => {
        goes(0, 1);
        for (let after = 20; after <= 180; after += 20) turns(after, after === 40 ? 13.3333 : -120);
        goes(190, 1);
        expect(wayTo('main').way).toBe('2027-01-11T09:12:51.100Z 1,20.5 +20 1,20.5~-120 '
            + '+100 1,20.5~13.33,-120,-120,-120,-120 +60 1,20.5~-120,-120,-120 +10 1,20.5');
    });

    it('says how far the wheel turned sideways, in all', () => {
        turns(0, 0, 30);
        turns(30, 0, 30);
        turns(60, 2, 12.5);
        expect(wayTo('main').way).toBe('2027-01-11T09:12:51.100Z 1,20.5~0/30 +60 1,20.5~0,2/42.5');
    });

    it('a drag has a way of its own, timed from its press', () => {
        const way = new PointerWay();
        for (let after = 30; after <= 190; after += 20) way.pass({ time: START + after, window: 'table', at: [after, 5] });
        expect(way.take('table', START)).toBe('+30 30,5 +100 130,5 +60 190,5');
        expect(way.take('table', START)).toBe('');
        expect(wayTo('main')).toEqual({});
    });

    it('lets the first places go when nothing is pressed for minutes', () => {
        // A hand that moves, stops, moves again: two places at a time.
        for (let i = 0; i < 1500; i++) {
            goes(i * 320, i);
            goes(i * 320 + 20, i + 0.5);
        }
        const way = wayTo('main').way!.split(' ');
        expect(way).toHaveLength(2 * 1001);
        expect(way.at(-1)).toBe('1499.5,20.5');
    });

    it('names the other windows it goes through', () => {
        goes(0, 1, { window: 'table' });
        goes(10, 2);
        // Told a little late by a page of its own: never before the place before.
        goes(5, 3, { window: 'overflow-viewer' });
        expect(wayTo('main').way).toBe('2027-01-11T09:12:51.100Z table:1,20.5 +10 2,20.5 +0 overflow-viewer:3,20.5');
    });

    it('goes with one gesture, and starts again after it', () => {
        goes(0, 1);
        expect(wayTo('main').way).toBeDefined();
        expect(wayTo('main')).toEqual({});
        goes(200, 2);
        expect(wayTo('main').way).toBe('2027-01-11T09:12:51.300Z 2,20.5');
    });

    it('goes with the next one too when no entry tells of the first', () => {
        goes(0, 1, { window: 'table' });
        turns(40, -120);
        expect(wayTo('table').way).toBe('2027-01-11T09:12:51.100Z 1,20.5 +40 main:1,20.5~-120');
        goes(500, 7);
        expect(wayTo('main', true).way).toBe('2027-01-11T09:12:51.100Z table:1,20.5 +40 1,20.5~-120 +460 7,20.5');
        goes(600, 8);
        expect(wayTo('main').way).toBe('2027-01-11T09:12:51.700Z 8,20.5');
    });

    it('a pointer at play for minutes lets its first places go', () => {
        for (let i = 0; i < 1500; i++) goes(i * 100, i);
        const places = wayTo('main').way!.split(' ');
        expect(places).toHaveLength(2000);
        expect(places[1]).toBe('500,20.5');
    });
});

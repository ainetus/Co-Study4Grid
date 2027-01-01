// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study. 

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { interactionLogger, toReplayLog, uniqueLogNames, withElementIds } from './interactionLogger';
import type { InteractionLogEntry } from '../types';

describe('interactionLogger', () => {
    beforeEach(() => {
        interactionLogger.clear();
    });

    it('records entries with incrementing seq and correct type', () => {
        interactionLogger.record('config_loaded', { network_path: '/data/net.xiidm' });
        interactionLogger.record('contingency_selected', { element: 'LINE_A' });

        const log = interactionLogger.getLog();
        expect(log).toHaveLength(2);
        expect(log[0].seq).toBe(0);
        expect(log[0].type).toBe('config_loaded');
        expect(log[0].details).toEqual({ network_path: '/data/net.xiidm' });
        expect(log[1].seq).toBe(1);
        expect(log[1].type).toBe('contingency_selected');
    });

    it('assigns ISO timestamps to entries', () => {
        interactionLogger.record('zoom_in');
        const log = interactionLogger.getLog();
        // Should be a valid ISO date string
        expect(() => new Date(log[0].timestamp)).not.toThrow();
        expect(new Date(log[0].timestamp).toISOString()).toBe(log[0].timestamp);
    });

    it('returns a correlation_id from record()', () => {
        const corrId = interactionLogger.record('analysis_step1_started', { element: 'LINE_X' });
        expect(typeof corrId).toBe('string');
        expect(corrId.length).toBeGreaterThan(0);

        const log = interactionLogger.getLog();
        expect(log[0].correlation_id).toBe(corrId);
    });

    it('accepts a custom correlation_id', () => {
        const customId = 'my-custom-id';
        const returned = interactionLogger.record('overload_toggled', {}, customId);
        expect(returned).toBe(customId);
        expect(interactionLogger.getLog()[0].correlation_id).toBe(customId);
    });

    it('recordCompletion links to correlation_id and computes duration_ms', () => {
        const startTs = new Date().toISOString();
        const corrId = interactionLogger.record('analysis_step1_started', { element: 'L1' });

        // Simulate a small delay
        vi.useFakeTimers();
        vi.advanceTimersByTime(500);

        interactionLogger.recordCompletion('analysis_step1_completed', corrId, {
            overloads_found: ['OL1', 'OL2'],
        }, startTs);

        vi.useRealTimers();

        const log = interactionLogger.getLog();
        expect(log).toHaveLength(2);
        expect(log[1].correlation_id).toBe(corrId);
        expect(log[1].type).toBe('analysis_step1_completed');
        expect(log[1].duration_ms).toBeGreaterThanOrEqual(0);
        expect(log[1].details).toEqual({ overloads_found: ['OL1', 'OL2'] });
    });

    it('getLog returns a copy, not a reference', () => {
        interactionLogger.record('zoom_in');
        const log1 = interactionLogger.getLog();
        const log2 = interactionLogger.getLog();
        expect(log1).not.toBe(log2);
        expect(log1).toEqual(log2);
    });

    it('clear() empties the log and resets seq counter', () => {
        interactionLogger.record('action_favorited', { action_id: 'a1' });
        interactionLogger.record('action_rejected', { action_id: 'a2' });
        expect(interactionLogger.getLog()).toHaveLength(2);

        interactionLogger.clear();
        expect(interactionLogger.getLog()).toHaveLength(0);

        // Seq should reset
        interactionLogger.record('zoom_reset');
        expect(interactionLogger.getLog()[0].seq).toBe(0);
    });

    it('maintains insertion order across many records', () => {
        const types = [
            'config_loaded', 'contingency_selected', 'analysis_step1_started',
            'overload_toggled', 'action_selected', 'diagram_tab_changed',
        ] as const;

        for (const t of types) {
            interactionLogger.record(t);
        }

        const log = interactionLogger.getLog();
        expect(log).toHaveLength(types.length);
        types.forEach((t, i) => {
            expect(log[i].type).toBe(t);
            expect(log[i].seq).toBe(i);
        });
    });

    it('defaults details to empty object when not provided', () => {
        interactionLogger.record('sld_overlay_closed');
        expect(interactionLogger.getLog()[0].details).toEqual({});
    });

    it('tracks multiple concurrent async operations with distinct correlation IDs', () => {
        const corr1 = interactionLogger.record('analysis_step1_started', { element: 'LINE_A' });
        const corr2 = interactionLogger.record('analysis_step2_started', { selected_overloads: ['OL1'] });

        expect(corr1).not.toBe(corr2);

        const startTs = new Date().toISOString();
        interactionLogger.recordCompletion('analysis_step2_completed', corr2, { actions_count: 5 }, startTs);
        interactionLogger.recordCompletion('analysis_step1_completed', corr1, { overloads_detected: 3 }, startTs);

        const log = interactionLogger.getLog();
        expect(log).toHaveLength(4);
        expect(log[2].correlation_id).toBe(corr2);
        expect(log[2].type).toBe('analysis_step2_completed');
        expect(log[3].correlation_id).toBe(corr1);
        expect(log[3].type).toBe('analysis_step1_completed');
    });

    it('supports all 34 interaction types without error', () => {
        const allTypes: import('../types').InteractionType[] = [
            'config_loaded', 'settings_opened', 'settings_tab_changed',
            'settings_applied', 'settings_cancelled', 'path_picked',
            'contingency_selected', 'contingency_confirmed',
            'analysis_step1_started', 'analysis_step1_completed',
            'overload_toggled', 'analysis_step2_started', 'analysis_step2_completed',
            'prioritized_actions_displayed',
            'action_selected', 'action_deselected', 'action_favorited',
            'action_unfavorited', 'action_rejected', 'action_unrejected',
            'manual_action_simulated',
            'combine_modal_opened', 'combine_modal_closed',
            'combine_pair_toggled', 'combine_pair_estimated', 'combine_pair_simulated',
            'diagram_tab_changed', 'view_mode_changed', 'voltage_range_changed',
            'asset_clicked', 'zoom_in', 'zoom_out', 'zoom_reset',
            'inspect_query_changed',
            'sld_overlay_opened', 'sld_overlay_tab_changed', 'sld_overlay_closed',
            'session_saved', 'session_reload_modal_opened', 'session_reloaded',
        ];

        for (const t of allTypes) {
            interactionLogger.record(t, { test: true });
        }

        const log = interactionLogger.getLog();
        expect(log).toHaveLength(allTypes.length);
        allTypes.forEach((t, i) => {
            expect(log[i].type).toBe(t);
        });
    });

    it('getLog entries are JSON-serializable', () => {
        interactionLogger.record('config_loaded', { path: '/data/net.xiidm', nested: { a: 1 } });
        interactionLogger.record('zoom_in');
        const startTs = new Date().toISOString();
        const corrId = interactionLogger.record('analysis_step1_started');
        interactionLogger.recordCompletion('analysis_step1_completed', corrId, { count: 3 }, startTs);

        const log = interactionLogger.getLog();
        const json = JSON.stringify(log);
        const parsed = JSON.parse(json);
        expect(parsed).toHaveLength(4);
        expect(parsed[0].type).toBe('config_loaded');
        expect(parsed[0].details.nested.a).toBe(1);
        expect(parsed[3].duration_ms).toBeGreaterThanOrEqual(0);
    });

    it('preserves complex detail objects including arrays and nested data', () => {
        interactionLogger.record('analysis_step2_started', {
            selected_overloads: ['LINE_A', 'LINE_B'],
            monitor_deselected: false,
            config: { factor: 0.95, threshold: 0.02 },
        });

        const entry = interactionLogger.getLog()[0];
        expect(entry.details.selected_overloads).toEqual(['LINE_A', 'LINE_B']);
        expect(entry.details.monitor_deselected).toBe(false);
        expect((entry.details.config as Record<string, unknown>).factor).toBe(0.95);
    });

    it('duration_ms is positive for recordCompletion with real time gap', async () => {
        const startTs = new Date().toISOString();
        const corrId = interactionLogger.record('analysis_step1_started');

        // Use fake timers to simulate 250ms delay
        vi.useFakeTimers();
        vi.advanceTimersByTime(250);

        interactionLogger.recordCompletion('analysis_step1_completed', corrId, {}, startTs);
        vi.useRealTimers();

        const log = interactionLogger.getLog();
        expect(log[1].duration_ms).toBeGreaterThanOrEqual(200);
    });

    it('seq continues incrementing across record and recordCompletion calls', () => {
        const startTs = new Date().toISOString();
        interactionLogger.record('zoom_in');                              // seq 0
        interactionLogger.record('zoom_out');                             // seq 1
        const corrId = interactionLogger.record('analysis_step1_started'); // seq 2
        interactionLogger.recordCompletion('analysis_step1_completed', corrId, {}, startTs); // seq 3
        interactionLogger.record('zoom_reset');                           // seq 4

        const log = interactionLogger.getLog();
        expect(log.map(e => e.seq)).toEqual([0, 1, 2, 3, 4]);
    });

    describe('log scope', () => {
        it('startStudyScope restarts the log for a new study', () => {
            interactionLogger.record('zoom_in', { tab: 'n' });
            interactionLogger.startStudyScope();
            expect(interactionLogger.getLog()).toEqual([]);
            interactionLogger.record('config_loaded', {});
            expect(interactionLogger.getLog()[0].seq).toBe(0);
        });

        it('keeps the log across study loads while the scope is held (Game Mode)', () => {
            interactionLogger.holdScope(true);
            try {
                interactionLogger.record('game_session_started', {});
                interactionLogger.startStudyScope();
                interactionLogger.record('config_loaded', {});
                expect(interactionLogger.getLog().map(e => e.type))
                    .toEqual(['game_session_started', 'config_loaded']);
            } finally {
                interactionLogger.holdScope(false);
            }
            interactionLogger.startStudyScope();
            expect(interactionLogger.getLog()).toEqual([]);
        });
    });

    describe('elements by name', () => {
        const NAMES = {
            'relation_5674744-225': 'ATTAQUE — MANDARINS',
            'relation_1-225': 'PONTEAU — REALTOR',
            'relation_2-225': 'PONTEAU — REALTOR', // its parallel circuit
            VL_MANDA: 'MANDARINS 225kV',
            GEN_7: 'Generator — MANDARINS 225kV',
        };

        beforeEach(() => interactionLogger.setElementNames(NAMES));
        afterEach(() => interactionLogger.setElementNames({}));

        it('gives parallel circuits an index, as their SLD feeders have', () => {
            const names = uniqueLogNames(NAMES);
            expect(names.get('relation_1-225')).toBe('PONTEAU — REALTOR 1');
            expect(names.get('relation_2-225')).toBe('PONTEAU — REALTOR 2');
            expect(names.get('relation_5674744-225')).toBe('ATTAQUE — MANDARINS');
            expect(uniqueLogNames({ X: 'X', Y: '' }).size).toBe(0); // no real name: stays an id
        });

        it('logs every element by its name, its id kept in the entry', () => {
            interactionLogger.record('analysis_step2_started', {
                element: 'relation_5674744-225+relation_1-225',
                selected_overloads: ['relation_2-225'],
                all_overloads: ['relation_2-225', 'UNKNOWN_LINE'],
                monitor_deselected: false,
            });
            interactionLogger.record('sld_topology_simulated', {
                voltage_level_id: 'VL_MANDA', switches: { SW_1: true }, injections: { GEN_7: 120 },
            });
            interactionLogger.record('zoom_in', { tab: 'n' });

            const [step2, sld, zoom] = interactionLogger.getLog();
            expect(step2.details).toEqual({
                element: 'ATTAQUE — MANDARINS + PONTEAU — REALTOR 1',
                selected_overloads: ['PONTEAU — REALTOR 2'],
                all_overloads: ['PONTEAU — REALTOR 2', 'UNKNOWN_LINE'],
                monitor_deselected: false,
            });
            expect(step2.ids).toEqual({
                'ATTAQUE — MANDARINS': 'relation_5674744-225',
                'PONTEAU — REALTOR 1': 'relation_1-225',
                'PONTEAU — REALTOR 2': 'relation_2-225',
            });
            expect(sld.details).toEqual({
                voltage_level_id: 'MANDARINS 225kV',
                switches: { SW_1: true },
                injections: { 'Generator — MANDARINS 225kV': 120 },
            });
            expect(zoom.ids).toBeUndefined(); // no element: no map
        });

        it('maps a log back to ids for a replay, exactly', () => {
            const details = {
                element: 'relation_5674744-225+relation_1-225',
                overloads_found: ['relation_2-225', 'relation_1-225'],
                injections: { GEN_7: 120 },
                message: 'Detected 2 overloads.',
            };
            interactionLogger.record('analysis_step1_completed', details);
            const [replayed] = toReplayLog(interactionLogger.getLog());
            expect(replayed.details).toEqual(details);
            expect(replayed.ids).toBeUndefined();
        });

        it('leaves a log from before the names as it is', () => {
            const old: InteractionLogEntry = {
                seq: 0, timestamp: '2026-01-01T00:00:00.000Z', type: 'contingency_applied',
                details: { elements: ['relation_1-225'] },
            };
            expect(withElementIds(old)).toBe(old);
        });
    });

    describe('gestures that settle (recordSettled)', () => {
        beforeEach(() => { vi.useFakeTimers(); });
        afterEach(() => { vi.useRealTimers(); });
        const types = () => interactionLogger.getLog().map(e => e.type);

        it('logs the last change once it rests, at the time it was made', () => {
            vi.setSystemTime(new Date('2027-01-01T10:00:00.000Z'));
            interactionLogger.recordSettled('scroll_settled', { area: 'a', top: 1, left: 0 });
            vi.advanceTimersByTime(300);
            interactionLogger.recordSettled('scroll_settled', { area: 'a', top: 9, left: 0 });
            vi.advanceTimersByTime(5000);
            const log = interactionLogger.getLog();
            expect(log.map(e => e.details)).toEqual([{ area: 'a', top: 9, left: 0 }]);
            expect(log[0].timestamp).toBe('2027-01-01T10:00:00.300Z');
        });

        it('a field typed in says what it read before: a text every 0.1 s at most', () => {
            const types = (value: string, after: number) => {
                vi.advanceTimersByTime(after);
                interactionLogger.setGesture({ n: 1, kind: 'input', on: 'search', value });
                interactionLogger.recordSettled('input_changed', { control: 'search', value }, 'search');
                interactionLogger.setGesture(null);
            };
            types('', 0);
            types('s', 300);
            types('sa', 60);
            types('sau', 40);
            types('sauc', 120);
            types('sauca', 399);
            vi.advanceTimersByTime(400);
            types('saucat', 1);
            const typed = interactionLogger.getLog().map(e => e.gesture?.typed);
            expect(typed).toEqual([[[919, ''], [619, 's'], [519, 'sau'], [399, 'sauc']], undefined]);
        });

        it('comes before the next event, whatever is waiting', () => {
            interactionLogger.recordSettled('input_changed', { control: 'search', value: 'ab' }, 'search');
            interactionLogger.recordSettled('scroll_settled', { area: 'a', top: 1, left: 0 }, 'scroll');
            interactionLogger.record('diagram_tab_changed', { tab: 'n' });
            expect(types()).toEqual(['input_changed', 'scroll_settled', 'diagram_tab_changed']);
            vi.advanceTimersByTime(5000);
            expect(types()).toHaveLength(3);
        });

        it('keeps the order of the last changes, not of the first ones', () => {
            interactionLogger.recordSettled('input_changed', { value: 'a' }, 'search');
            vi.advanceTimersByTime(10);
            interactionLogger.recordSettled('scroll_settled', { top: 1 }, 'scroll');
            vi.advanceTimersByTime(10);
            interactionLogger.recordSettled('input_changed', { value: 'ab' }, 'search');
            expect(types()).toEqual(['scroll_settled', 'input_changed']);
        });

        it('one that rests takes those before it along, not those after', () => {
            interactionLogger.recordSettled('scroll_settled', { top: 1 }, 'slow', 2000);
            vi.advanceTimersByTime(10);
            interactionLogger.recordSettled('input_changed', { value: 'a' }, 'quick', 100);
            vi.advanceTimersByTime(10);
            interactionLogger.recordSettled('sld_view_settled', { scale: 2 }, 'later', 2000);
            vi.advanceTimersByTime(100);
            interactionLogger.dropSettled('later');
            expect(types()).toEqual(['scroll_settled', 'input_changed']);
        });

        it('is forgotten when it came back to where it was, or when the log restarts', () => {
            interactionLogger.recordSettled('scroll_settled', { top: 1 }, 'scroll');
            interactionLogger.dropSettled('scroll');
            expect(types()).toEqual([]);
            interactionLogger.recordSettled('scroll_settled', { top: 1 }, 'scroll');
            interactionLogger.startStudyScope();
            vi.advanceTimersByTime(5000);
            expect(types()).toEqual([]);
        });
    });

    describe('gestures on screen', () => {
        const click = { n: 1, kind: 'click' as const, on: 'tab-button-n', at: [10, 20] as [number, number] };
        afterEach(() => { interactionLogger.setGesture(null); });

        it('stamps what is recorded while the page reacts to one, not what an answer brings', () => {
            interactionLogger.setGesture(click);
            const id = interactionLogger.record('analysis_step1_started', { element: 'L' });
            interactionLogger.recordCompletion('analysis_step1_completed', id, {}, new Date().toISOString());
            interactionLogger.setGesture(null);
            interactionLogger.record('prioritized_actions_displayed', { n_actions: 1 });
            expect(interactionLogger.getLog().map(e => e.gesture)).toEqual([click, undefined, undefined]);
            expect(interactionLogger.hasLogged(click)).toBe(true);
        });

        it('stamps a settled event with the gesture that made it, not the one that ends it', () => {
            const typing = { n: 2, kind: 'input' as const, on: 'search', value: 'ab' };
            interactionLogger.setGesture(typing);
            interactionLogger.recordSettled('input_changed', { control: 'search', value: 'ab' });
            // It counts as logged at once: the generic event is not needed.
            expect(interactionLogger.hasLogged(typing)).toBe(true);
            interactionLogger.setGesture(click);
            interactionLogger.record('diagram_tab_changed', { tab: 'n' });
            expect(interactionLogger.getLog().map(e => e.gesture)).toEqual([typing, click]);
        });
    });

    it('counts its scopes: a new one each time the log restarts', () => {
        const { scope } = interactionLogger;
        interactionLogger.record('zoom_in', { tab: 'n' });
        expect(interactionLogger.scope).toBe(scope);
        interactionLogger.startStudyScope();
        expect(interactionLogger.scope).toBe(scope + 1);
    });

    describe('restore (Load Session)', () => {
        it('puts the saved log back, the reload\'s own events after it', () => {
            const saved: InteractionLogEntry[] = [
                { seq: 0, timestamp: 't0', type: 'config_loaded', details: {} },
                { seq: 7, timestamp: 't1', type: 'action_favorited', details: { action_id: 'a' } },
            ];
            interactionLogger.record('zoom_in', { tab: 'n' }); // before the reload: dropped
            const { scope } = interactionLogger;
            const since = interactionLogger.startReload();
            expect(interactionLogger.scope).toBe(scope + 1);
            interactionLogger.record('view_state', { flow_metric: 'p' }); // the reload's reset

            interactionLogger.restore(saved, since);
            interactionLogger.record('session_reloaded', { session_name: 's' });

            const log = interactionLogger.getLog();
            expect(log.map(e => e.type)).toEqual(['config_loaded', 'action_favorited', 'view_state', 'session_reloaded']);
            expect(log.map(e => e.seq)).toEqual([0, 7, 8, 9]);
        });

        it('keeps a held (Game Mode) log', () => {
            interactionLogger.holdScope(true);
            try {
                interactionLogger.record('game_session_started', {});
                interactionLogger.restore([{ seq: 0, timestamp: 't', type: 'config_loaded', details: {} }], 0);
                expect(interactionLogger.getLog().map(e => e.type)).toEqual(['game_session_started']);
            } finally {
                interactionLogger.holdScope(false);
            }
        });
    });
});

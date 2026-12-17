// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, expect, it } from 'vitest';
import type { ActionDetail, ActionTopology } from '../types';
import { NO_TWINS, actionEffectKey, findActionTwins, repeatsByAction, withoutRepeats } from './actionTwins';

const EMPTY_TOPO: ActionTopology = {
    lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {},
};

const detail = (topo: Partial<ActionTopology> | undefined, extra: Partial<ActionDetail> = {}): ActionDetail => ({
    description_unitaire: 'action',
    rho_before: [1.05],
    rho_after: [0.7],
    max_rho: 0.7,
    max_rho_line: 'P.ORGL61RQROU',
    is_rho_reduction: true,
    action_topology: topo ? { ...EMPTY_TOPO, ...topo } : undefined,
    ...extra,
});

// The shapes the backend sends on the fr225_400 situation (contingency
// ATTAQL72MANDA): the SLD edit carries the breaker only; the recommender's
// catalogue action adds the branches it moves to bus 2 and its VL hint.
const USER_ID = 'user_topo_VL_way_1271288345-400_1765900000000';
const SUGGESTED_ID = 'open_coupler_VL_way_1271288345-400';
const userCoupling = detail(
    { switches: { 'VL_way_1271288345-400_COUPL': true } },
    { origin: 'user', is_manual: true },
);
const suggestedCoupling = detail({
    lines_or_bus: { 'relation_5674501-400': 2, 'relation_5674508-400': 2, 'T_way_1271288345-400-225': 2 },
    pst_tap: {}, substations: {}, loads_p: {}, gens_p: {},
    switches: { 'VL_way_1271288345-400_COUPL': true },
    voltage_level_id: 'VL_way_1271288345-400',
}, { origin: 'expert' });

describe('actionEffectKey', () => {
    it('reads a switch action by its switches, not the bus moves that follow', () => {
        expect(actionEffectKey(userCoupling)).not.toBeNull();
        expect(actionEffectKey(userCoupling)).toBe(actionEffectKey(suggestedCoupling));
    });

    it('tells apart the opening and the closing of the same breaker', () => {
        const closing = detail({ switches: { 'VL_way_1271288345-400_COUPL': false } });
        expect(actionEffectKey(closing)).not.toBe(actionEffectKey(userCoupling));
    });

    it('ignores key order and float noise in setpoints', () => {
        const a = detail({ gens_p: { G1: 0, G2: 12.5 } });
        const b = detail({ gens_p: { G2: 12.5000001, G1: 0.0 } });
        expect(actionEffectKey(a)).toBe(actionEffectKey(b));
        expect(actionEffectKey(detail({ gens_p: { G1: 0, G2: 13 } }))).not.toBe(actionEffectKey(a));
    });

    it('keeps the bus assignments of an action without switches', () => {
        const discoA = detail({ lines_or_bus: { A: -1 }, lines_ex_bus: { A: -1 } });
        const discoB = detail({ lines_or_bus: { B: -1 }, lines_ex_bus: { B: -1 } });
        expect(actionEffectKey(discoA)).not.toBe(actionEffectKey(discoB));
    });

    it('reads a switch state given as 1 / 0 as open / closed', () => {
        const numeric = detail({ switches: { 'VL_way_1271288345-400_COUPL': 1 } });
        expect(actionEffectKey(numeric)).toBe(actionEffectKey(userCoupling));
    });

    it('is null when the details say nothing of the effect', () => {
        expect(actionEffectKey(detail(undefined))).toBeNull();
        expect(actionEffectKey(detail({}))).toBeNull();
        expect(actionEffectKey(detail({ voltage_level_id: 'VL_1' }))).toBeNull();
        expect(actionEffectKey(undefined)).toBeNull();
    });
});

describe('findActionTwins', () => {
    it('pairs a suggestion with the operator action it repeats under another id', () => {
        const twins = findActionTwins(
            { [USER_ID]: userCoupling, [SUGGESTED_ID]: suggestedCoupling, other: detail({ switches: { X: true } }, { origin: 'expert' }) },
            new Set([SUGGESTED_ID, 'other']),
            'expert',
        );
        expect([...twins.repeats]).toEqual([[SUGGESTED_ID, USER_ID]]);
        expect([...twins.alsoSuggestedBy]).toEqual([[USER_ID, 'expert']]);
    });

    it('holds whichever was simulated first', () => {
        const twins = findActionTwins({ [SUGGESTED_ID]: suggestedCoupling, [USER_ID]: userCoupling }, new Set(), 'expert');
        expect(twins.repeats.get(SUGGESTED_ID)).toBe(USER_ID);
    });

    it('names the model that made the suggestion', () => {
        const twins = findActionTwins(
            { [USER_ID]: userCoupling, [SUGGESTED_ID]: { ...suggestedCoupling, origin: 'random_overflow' } },
            new Set([SUGGESTED_ID]),
            'expert',
        );
        expect(twins.alsoSuggestedBy.get(USER_ID)).toBe('random_overflow');
    });

    it('tags a first guess the model re-emits under the same id, without hiding anything', () => {
        const twins = findActionTwins({ disco_A: detail({ lines_or_bus: { A: -1 } }, { origin: 'user' }) }, new Set(['disco_A']), 'random');
        expect(twins.repeats.size).toBe(0);
        expect(twins.alsoSuggestedBy.get('disco_A')).toBe('random');
    });

    it('leaves two suggestions alike alone when the operator played neither', () => {
        const twins = findActionTwins(
            { [SUGGESTED_ID]: suggestedCoupling, dup: { ...suggestedCoupling } },
            new Set([SUGGESTED_ID, 'dup']),
            'expert',
        );
        expect(twins).toBe(NO_TWINS);
    });

    it('leaves combined actions out', () => {
        const twins = findActionTwins(
            { [`base+${USER_ID}`]: userCoupling, [SUGGESTED_ID]: suggestedCoupling },
            new Set([SUGGESTED_ID]),
            'expert',
        );
        expect(twins).toBe(NO_TWINS);
    });

    it('never matches actions whose details say nothing of their effect', () => {
        const twins = findActionTwins(
            { u: detail(undefined, { origin: 'user' }), s: detail(undefined, { origin: 'expert' }) },
            new Set(['s']),
            'expert',
        );
        expect(twins).toBe(NO_TWINS);
    });
});

describe('repeatsByAction', () => {
    it('groups the repeating suggestions under the operator action they repeat', () => {
        const dup = { ...suggestedCoupling };
        const twins = findActionTwins(
            { [USER_ID]: userCoupling, [SUGGESTED_ID]: suggestedCoupling, dup },
            new Set([SUGGESTED_ID, 'dup']),
            'expert',
        );
        expect(repeatsByAction(twins)).toEqual([{ userId: USER_ID, suggestionIds: [SUGGESTED_ID, 'dup'] }]);
        expect(repeatsByAction(NO_TWINS)).toEqual([]);
    });
});

describe('withoutRepeats', () => {
    it('drops the repeating suggestions and keeps the operator action', () => {
        const actions = { [USER_ID]: userCoupling, [SUGGESTED_ID]: suggestedCoupling };
        const twins = findActionTwins(actions, new Set([SUGGESTED_ID]), 'expert');
        expect(Object.keys(withoutRepeats(actions, twins))).toEqual([USER_ID]);
    });

    it('returns the same object when nothing repeats', () => {
        const actions = { [USER_ID]: userCoupling };
        expect(withoutRepeats(actions, NO_TWINS)).toBe(actions);
        expect(withoutRepeats(undefined, NO_TWINS)).toBeUndefined();
    });
});

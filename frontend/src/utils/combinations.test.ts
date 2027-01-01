// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect } from 'vitest';
import type { ActionDetail, ActionTopology, CombinedAction } from '../types';
import {
    actionsWithin, combinedId, combinedParts, namedRefusal, notEstimated, numberOf, outdatedBy, sameSetpoints, setpointOwner,
    simulatedAs, simulationIn, stillHolds, topologiesOf,
} from './combinations';

const detail = (over: Partial<ActionDetail> = {}): ActionDetail => ({
    description_unitaire: 'desc', rho_before: [0.9], rho_after: [0.8], max_rho: 0.8, max_rho_line: 'L1', is_rho_reduction: true, ...over,
});
const topology = (over: Partial<ActionTopology> = {}): ActionTopology => ({
    lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {}, ...over,
});

describe('combinedId / combinedParts', () => {
    it('is the same whatever the order the actions come in, and splits back into them', () => {
        expect(combinedId(['reco_b', 'disco_a', 'pst_c'])).toBe('disco_a+pst_c+reco_b');
        expect(combinedId(new Set(['pst_c', 'reco_b', 'disco_a']))).toBe('disco_a+pst_c+reco_b');
        expect(combinedParts('disco_a+pst_c+reco_b')).toEqual(['disco_a', 'pst_c', 'reco_b']);
    });

    it('takes the actions of a combination among them, each once', () => {
        expect(combinedId(['reco_b+disco_a', 'disco_a', 'pst_c'])).toBe('disco_a+pst_c+reco_b');
    });

    it('is the action itself for one alone, nothing for none', () => {
        expect(combinedId(['disco_a'])).toBe('disco_a');
        expect(combinedParts('disco_a')).toEqual(['disco_a']);
        expect(combinedId([])).toBe('');
    });
});

describe('simulationIn', () => {
    it('is what was simulated, not what is only estimated', () => {
        const simulated = detail();
        expect(simulationIn(simulated)).toBe(simulated);
        expect(simulationIn(detail({ is_estimated: true }))).toBeNull();
        expect(simulationIn(detail({ rho_after: null }))).toBeNull();
        expect(simulationIn(undefined)).toBeNull();
    });

    it('holds a load flow that diverged, which gives no loading', () => {
        const diverged = detail({ rho_after: null, max_rho: 0, non_convergence: 'MAX_ITERATION_REACHED' });
        expect(simulationIn(diverged)).toBe(diverged);
    });
});

describe('topologiesOf', () => {
    const shedding = topology({ loads_p: { L_A: 12 } });
    const scores = {
        renewable_curtailment: {
            scores: { curtail_EVAC_1: 0.8 },
            params: { curtail_EVAC_1: { gen_names: ['W1', 'W2'], target_p_MW: { W1: 8, W2: 3 } } },
        },
    };

    it('is what each action sets, as its card has it, by its id — for one alone as for several', () => {
        const details = { load_shedding_A: detail({ action_topology: shedding }), disco_b: detail({ action_topology: topology() }) };
        expect(topologiesOf(['disco_b', 'load_shedding_A'], details, scores)).toEqual({ disco_b: topology(), load_shedding_A: shedding });
        expect(topologiesOf(['load_shedding_A'], details, scores)).toEqual({ load_shedding_A: shedding });
    });

    it('says what an antenna aggregate sets before it has a card, its card once it has', () => {
        expect(topologiesOf(['curtail_EVAC_1', 'reco_z'], {}, scores)).toEqual({ curtail_EVAC_1: { gens_p: { W1: 8, W2: 3 } } });
        const card = topology({ gens_p: { W1: 5, W2: 2 } });
        expect(topologiesOf(['curtail_EVAC_1'], { curtail_EVAC_1: detail({ action_topology: card }) }, scores)).toEqual({ curtail_EVAC_1: card });
    });

    it('is what the combination tells of an action without a card: a manoeuvre made on the others', () => {
        const manoeuvre = topology({ switches: { SW: true } });
        const details = {
            load_shedding_A: detail({ action_topology: shedding }),
            'load_shedding_A+user_topo_VL_1': detail({
                action_topology: topology({ actions: { load_shedding_A: topology({ loads_p: { L_A: 5 } }), user_topo_VL_1: manoeuvre } }),
            }),
        };
        expect(topologiesOf(['load_shedding_A', 'user_topo_VL_1'], details, scores)).toEqual({ load_shedding_A: shedding, user_topo_VL_1: manoeuvre });
    });

    it('is none for actions the backend knows by their id alone', () => {
        expect(topologiesOf(['disco_a', 'reco_z'], { disco_a: detail() }, undefined)).toBeNull();
        expect(topologiesOf(['disco_a'], undefined, scores)).toBeNull();
    });
});

describe('actionsWithin', () => {
    const shed = topology({ loads_p: { L_A: 12 } });
    const cut = topology({ lines_ex_bus: { L1: -1 }, lines_or_bus: { L1: -1 } });

    it('is each card, and what no card has for the actions without one', () => {
        const together = topology({ ...cut, loads_p: { L_A: 12, L_B: 3 }, gens_p: { G: 50 }, pst_tap: {} });
        expect(actionsWithin('cut+shed+user_topo_VL_1', {
            cut: detail({ action_topology: cut }), shed: detail({ action_topology: shed }),
            'cut+shed+user_topo_VL_1': detail({ action_topology: together }),
        })).toEqual({ cut, shed, user_topo_VL_1: topology({ loads_p: { L_B: 3 }, gens_p: { G: 50 }, pst_tap: {} }) });
    });

    it('gives an action without a card an element that a card has at another MW', () => {
        const details = { shed: detail({ action_topology: shed }), 'shed+user_topo_VL_1': detail({ action_topology: topology({ loads_p: { L_A: 40 } }) }) };
        expect(actionsWithin('shed+user_topo_VL_1', details)).toMatchObject({ user_topo_VL_1: { loads_p: { L_A: 40 } } });
    });

    it('says nothing of an action without a card when the cards tell every MW and tap', () => {
        const details = { shed: detail({ action_topology: shed }), 'cut+shed': detail({ action_topology: topology({ ...cut, ...shed }) }) };
        expect(actionsWithin('cut+shed', details)).toEqual({ shed });
    });

    it('is not asked of the cards when every action has one: one may be at another MW since', () => {
        const details = {
            cut: detail({ action_topology: cut }), shed: detail({ action_topology: shed }),
            'cut+shed': detail({ action_topology: topology({ ...cut, loads_p: { L_A: 40 } }) }),
        };
        expect(actionsWithin('cut+shed', details)).toBeUndefined();
        expect(stillHolds('cut+shed', details)).toBe(false);
    });
});

describe('sameSetpoints', () => {
    const at = topology({ loads_p: { L_A: 12 }, gens_p: { G_A: 40 }, pst_tap: { T_A: 5 } });

    it('holds as long as every MW and tap it sets is the same elsewhere, to the kW', () => {
        expect(sameSetpoints(at, [topology({ loads_p: { L_A: 12.0004 } }), topology({ gens_p: { G_A: 40 }, pst_tap: { T_A: 5 } })])).toBe(true);
        expect(sameSetpoints(at, [topology({ loads_p: { L_A: 12.1 } })])).toBe(false);
        expect(sameSetpoints(at, [topology({ gens_p: { G_A: 0 } })])).toBe(false);
        expect(sameSetpoints(at, [topology({ pst_tap: { T_A: 6 } })])).toBe(false);
    });

    it('is not told by an element nobody else sets, nor by an action without a topology', () => {
        expect(sameSetpoints(at, [])).toBe(true);
        expect(sameSetpoints(at, [undefined, topology({ loads_p: { L_B: 3 } })])).toBe(true);
        expect(sameSetpoints(undefined, [at])).toBe(true);
    });

    it('holds when one of several actions on the same element sets it so', () => {
        expect(sameSetpoints(topology({ loads_p: { L_A: 12 } }), [topology({ loads_p: { L_A: 9 } }), at])).toBe(true);
    });
});

describe('stillHolds', () => {
    const shed = (mw: number) => detail({ action_topology: topology({ loads_p: { L_A: mw } }) });
    const cut = detail({ action_topology: topology({ lines_ex_bus: { L1: -1 } }) });

    it('is false once an action of the combination is at another MW than when they were simulated together', () => {
        expect(stillHolds('a+b', { 'a+b': shed(12), a: shed(12), b: cut })).toBe(true);
        expect(stillHolds('a+b', { 'a+b': shed(12), a: shed(9), b: cut })).toBe(false);
    });

    it('compares each card with what its action did in the combination, when another sets the same element after it', () => {
        const actions = { shed: topology({ loads_p: { L_A: 12 } }), user_topo_VL_1: topology({ loads_p: { L_A: 5 } }) };
        const id = 'shed+user_topo_VL_1', together = detail({ action_topology: topology({ loads_p: { L_A: 5 }, actions }) });
        expect(stillHolds(id, { [id]: together, shed: shed(12) })).toBe(true);
        expect(stillHolds(id, { [id]: together, shed: shed(9) })).toBe(false);
    });

    it('is true of an action alone, of one of the actions without a card, and of what is not simulated', () => {
        expect(stillHolds('a', { a: shed(9) })).toBe(true);
        expect(stillHolds('a+b', { 'a+b': shed(12), b: cut })).toBe(true);
        expect(stillHolds('a+b', {})).toBe(true);
    });
});

describe('setpointOwner', () => {
    const shed = detail({ load_shedding_details: [{ load_name: 'L_A', voltage_level_id: null, shedded_mw: 12 }] });
    const curtail = detail({ curtailment_details: [{ gen_name: 'W', voltage_level_id: null, curtailed_mw: 5 }] });
    const tap = detail({ pst_details: [{ pst_name: 'T', tap_position: 5, low_tap: 0, high_tap: 10 }] });
    /** The cards of some actions, and of all of them together: what each gives, and what the ones without a card do. */
    const cards = (own: Record<string, ActionDetail>, made: Record<string, Partial<ActionTopology>> = {}, given: Partial<ActionDetail> = {}) => {
        const actions = Object.fromEntries(Object.entries(made).map(([id, does]) => [id, topology(does)]));
        const together = Object.assign({}, detail(), ...Object.values(own), given, { action_topology: topology({ actions }) });
        return { ...own, [[...Object.keys(own), ...Object.keys(made)].join('+')]: together };
    };

    it('is the one action of the combination that sets an MW, or a tap', () => {
        const details = cards({ disco_a: detail(), manual_1: shed, manual_2: tap });
        expect(setpointOwner('disco_a+manual_1+manual_2', 'mw', details)).toBe('manual_1');
        expect(setpointOwner('disco_a+manual_1+manual_2', 'tap', details)).toBe('manual_2');
    });

    it('is none when several do, or none does', () => {
        expect(setpointOwner('manual_1+manual_2', 'mw', cards({ manual_1: shed, manual_2: curtail }))).toBeNull();
        expect(setpointOwner('disco_a+reco_b', 'mw', cards({ disco_a: detail(), reco_b: detail() }))).toBeNull();
        expect(setpointOwner('disco_a+reco_b', 'mw', {})).toBeNull();
    });

    it('tells an action without a card by what the card of the combination gives', () => {
        const own = { disco_a: detail() };
        expect(setpointOwner('disco_a+x', 'mw', cards(own, { x: { loads_p: { L_A: 5 } } }, shed))).toBe('x');
        expect(setpointOwner('disco_a+x', 'mw', cards(own, { x: { gens_p: { W: 3 } } }, curtail))).toBe('x');
        expect(setpointOwner('disco_a+x', 'tap', cards(own, { x: { pst_tap: { T: 5 } } }, tap))).toBe('x');
        expect(setpointOwner('disco_a+x', 'mw', cards(own, { x: { pst_tap: { T: 5 } } }, tap))).toBeNull();
    });

    it('is not a manoeuvre that sets the MW of a generator the card gives none of', () => {
        expect(setpointOwner('shed+user_topo_VL_1', 'mw', cards({ shed }, { user_topo_VL_1: { gens_p: { G: 50 } } }))).toBe('shed');
        const both = { load_shedding_details: [...shed.load_shedding_details!, { load_name: 'L_B', voltage_level_id: null, shedded_mw: 3 }] };
        expect(setpointOwner('shed+user_topo_VL_1', 'mw', cards({ shed }, { user_topo_VL_1: { loads_p: { L_B: 5 } } }, both))).toBeNull();
    });

    it('is the last of the actions that set one element: it is applied over the others', () => {
        expect(setpointOwner('shed+user_topo_VL_1', 'mw', cards({ shed }, { user_topo_VL_1: { loads_p: { L_A: 5 } } }))).toBe('user_topo_VL_1');
    });

    it('is the action itself for one alone', () => {
        expect(setpointOwner('manual_1', 'mw', { manual_1: shed })).toBe('manual_1');
    });
});

describe('simulatedAs', () => {
    it('changes when one of the actions is simulated again, not when its card is copied', () => {
        const details = { a: detail(), b: detail() };
        const before = simulatedAs(['a', 'b'], details);
        expect(simulatedAs(['a', 'b'], { ...details, a: { ...details.a, description_unitaire: 'starred' } })).toBe(before);
        expect(simulatedAs(['a', 'b'], { ...details, c: detail() })).toBe(before);
        expect(simulatedAs(['a', 'b'], { ...details, a: detail() })).not.toBe(before);
    });

    it('tells an action not simulated yet from the same one simulated', () => {
        expect(simulatedAs(['a', 'b'], {})).not.toBe(simulatedAs(['a', 'b'], { a: detail() }));
    });

    it('tells apart two failed simulations, which bring no loadings', () => {
        const failed = () => detail({ rho_after: null, non_convergence: 'FAILED' });
        const first = failed();
        expect(simulatedAs(['a'], { a: first })).toBe(simulatedAs(['a'], { a: first }));
        expect(simulatedAs(['a'], { a: first })).not.toBe(simulatedAs(['a'], { a: failed() }));
    });
});

describe('numberOf', () => {
    it('is one number per object, 0 for none', () => {
        const [a, b] = [{}, {}];
        expect(numberOf(a)).toBe(numberOf(a));
        expect(numberOf(a)).not.toBe(numberOf(b));
        expect(numberOf(null)).toBe(0);
        expect(numberOf(undefined)).toBe(0);
    });
});

describe('outdatedBy', () => {
    const estimate = (ids: string[]): CombinedAction => ({ action_ids: ids, betas: ids.map(() => 1), max_rho: 0.7, max_rho_line: 'L' });
    const combined = {
        'a+b': estimate(['a', 'b']), 'a+b+c': estimate(['a', 'b', 'c']), 'b+c': estimate(['b', 'c']), 'ab+c': estimate(['ab', 'c']),
    };

    const shedding = (mw: number) => ({ action_topology: { loads_p: { LOAD_A: mw } } }) as unknown as ActionDetail;

    it('marks the combinations an action at another MW is part of, their figures kept, the others untouched', () => {
        const after = outdatedBy('a', shedding(10), shedding(30), combined)!;
        expect(Object.keys(after).filter(id => after[id].outdated)).toEqual(['a+b', 'a+b+c']);
        expect(after['a+b'].max_rho).toBe(0.7);
        expect(after['b+c']).toBe(combined['b+c']);
        expect(combined['a+b']).not.toHaveProperty('outdated');
    });

    it('makes a new mark each time, so that an answer asked before it is told from one asked after', () => {
        const once = outdatedBy('a', shedding(10), shedding(30), combined)!;
        expect(outdatedBy('a', shedding(20), shedding(10), once)!['a+b']).not.toBe(once['a+b']);
    });

    it('leaves everything as it is when the action is as it was, or part of none', () => {
        expect(outdatedBy('a', shedding(30), shedding(30), combined)).toBe(combined);
        expect(outdatedBy('z', shedding(10), shedding(30), combined)).toBe(combined);
        expect(outdatedBy('a', shedding(10), shedding(30), undefined)).toBeUndefined();
    });

    it('marks them when nothing says what the action was', () => {
        expect(outdatedBy('a', shedding(10), undefined, combined)!['a+b'].outdated).toBe(true);
        expect(outdatedBy('a', shedding(10), {} as ActionDetail, combined)!['a+b'].outdated).toBe(true);
    });
});

describe('namedRefusal', () => {
    const nameOf = (id: string) => ({ disco_a: 'Branch - MANDAL71WARAN', reco_b: "Branch - L'ISLE $& 225" }[id] ?? id);

    it('reads each action by its name, wherever it is quoted', () => {
        expect(namedRefusal("'disco_a' and 'reco_b' act on the same element: 'disco_a' first.", ['disco_a', 'reco_b'], nameOf))
            .toBe("“Branch - MANDAL71WARAN” and “Branch - L'ISLE $& 225” act on the same element: “Branch - MANDAL71WARAN” first.");
    });

    it('leaves a message that quotes none as it is', () => {
        expect(namedRefusal('Network Error', ['disco_a'], nameOf)).toBe('Network Error');
    });
});

describe('notEstimated', () => {
    it('is a combination with a reason in place of the figures', () => {
        expect(notEstimated(['a', 'b'], 'Network Error')).toEqual({ action_ids: ['a', 'b'], error: 'Network Error' });
    });
});

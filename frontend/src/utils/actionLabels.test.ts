// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, it, expect } from 'vitest';
import { actionIdTargets, actionTitle, collectActionTargets, describeTarget, groupTitleTargets, humanizeIds, idTooltip, manualActionVoltageLevel, pendingTitle, pinTitles, type ActionTarget } from './actionLabels';
import type { ActionDetail, EdgeMeta, NodeMeta } from '../types';

const names: Record<string, string> = {
    'X_GB_way_1271288345-400': 'Exchange with GB',
    'VL_way_1271288345-400': 'MANDARINS 400kV',
    'relation_5674501-400': 'MANDAL71WARAN',
};
const displayName = (id: string) => names[id] ?? id;

const topo = { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {} };
const details = (over: Partial<ActionDetail> = {}): ActionDetail => ({
    description_unitaire: '', rho_before: null, rho_after: null, max_rho: null, max_rho_line: '',
    is_rho_reduction: true, action_topology: topo, ...over,
});

describe('humanizeIds', () => {
    it('reads every known id of a text by its name', () => {
        expect(humanizeIds("Effacement 'X_GB_way_1271288345-400' ('VL_way_1271288345-400')", displayName))
            .toBe("Effacement 'Exchange with GB' ('MANDARINS 400kV')");
    });

    it('leaves words, unknown ids and punctuation alone', () => {
        expect(humanizeIds('Manoeuvre manuelle sur VL_way_1271288345-400: SW_1 ouvert, relation_5674501-400 fermé', displayName))
            .toBe('Manoeuvre manuelle sur MANDARINS 400kV: SW_1 ouvert, MANDAL71WARAN fermé');
    });
});

describe('manualActionVoltageLevel', () => {
    it('reads the voltage level a user-built manoeuvre id was minted on', () => {
        expect(manualActionVoltageLevel('user_topo_VL_way_1271288345-400_1795338763679')).toBe('VL_way_1271288345-400');
    });

    it('is null for any other action', () => {
        expect(manualActionVoltageLevel('disco_relation_5674501-400')).toBeNull();
        expect(manualActionVoltageLevel('user_topo_')).toBeNull();
    });
});

describe('collectActionTargets', () => {
    it('titles a line action with its line', () => {
        const t = collectActionTargets('disco_L1', details({ action_topology: { ...topo, lines_or_bus: { L1: -1 } } }), null, null);
        expect(t.title).toEqual([{ id: 'L1', kind: 'line', role: 'branch' }]);
        expect(t.locations).toEqual([]);
    });

    it('titles an injection action with its elements, their voltage levels as locations', () => {
        const t = collectActionTargets('load_shedding_X', details({
            load_shedding_details: [{ load_name: 'X', voltage_level_id: 'VL_M', shedded_mw: 5 }],
        }), null, null);
        expect(t.title).toEqual([{ id: 'X', kind: 'equipment', role: 'load' }]);
        expect(t.locations).toEqual([{ id: 'VL_M', kind: 'vl' }]);
    });

    it('types a curtailed or redispatched generator as a generator', () => {
        const rc = collectActionTargets('curtail_G', details({
            curtailment_details: [{ gen_name: 'G', voltage_level_id: 'VL_M', curtailed_mw: 5 }],
        }), null, null);
        expect(rc.title).toEqual([{ id: 'G', kind: 'equipment', role: 'generator' }]);
        const rd = collectActionTargets('redispatch_G', details({
            redispatch_details: [{ gen_name: 'G', voltage_level_id: 'VL_M', delta_mw: 5, target_mw: 50, direction: 'up' }],
        }), null, null);
        expect(rd.title).toEqual([{ id: 'G', kind: 'equipment', role: 'generator' }]);
    });

    it('titles a coupling action with its voltage level hint, which is also its SLD chip', () => {
        const t = collectActionTargets('open_coupler_VL_M', details({
            description_unitaire: "Ouverture du couplage dans le poste 'VL_M'",
            action_topology: { ...topo, voltage_level_id: 'VL_M' } as ActionDetail['action_topology'],
        }), null, null);
        expect(t.title).toEqual([{ id: 'VL_M', kind: 'vl', role: 'coupling' }]);
        expect(t.locations).toEqual([{ id: 'VL_M', kind: 'vl' }]);
    });

    it('titles a manual manoeuvre — combined or not — with the voltage level it was built on', () => {
        expect(collectActionTargets('user_topo_VL_M_17', details(), null, null).title)
            .toEqual([{ id: 'VL_M', kind: 'vl', role: 'substation' }]);
        const combined = collectActionTargets('disco_L1+user_topo_VL_N_18',
            details({ action_topology: { ...topo, lines_or_bus: { L1: -1 } } }), null, null);
        expect(combined.title).toEqual([
            { id: 'L1', kind: 'line', role: 'branch' }, { id: 'VL_N', kind: 'vl', role: 'substation' },
        ]);
    });

    it('calls a manual manoeuvre that opens a coupler a coupling, and a phase shifter its own type', () => {
        const manoeuvre = collectActionTargets('user_topo_VL_M_17', details({
            description_unitaire: 'Manoeuvre manuelle sur VL_M: disjoncteur COUPL.1 ouvert',
        }), null, null);
        expect(manoeuvre.title).toEqual([{ id: 'VL_M', kind: 'vl', role: 'coupling' }]);
        const pst = collectActionTargets('pst_tap_1', details({ action_topology: { ...topo, pst_tap: { PST_1: 3 } } }), null, null);
        expect(pst.title).toEqual([{ id: 'PST_1', kind: 'line', role: 'phaseShifter' }]);
    });

    it('names an element once, even when the metadata finds it again', () => {
        const nodes = new Map<string, NodeMeta>([['VL_M', { equipmentId: 'VL_M' } as NodeMeta]]);
        const t = collectActionTargets('user_topo_VL_M_17', details({ description_unitaire: "poste 'VL_M'" }), nodes, null);
        expect(t.title).toEqual([{ id: 'VL_M', kind: 'vl', role: 'substation' }]);
    });

    it('falls back to the injections of the topology when nothing else names the action', () => {
        const t = collectActionTargets('act', details({ action_topology: { ...topo, loads_p: { LOAD_1: 0 } } }), null, null);
        expect(t.title).toEqual([{ id: 'LOAD_1', kind: 'equipment', role: 'load' }]);
    });

    describe('SLD chips of a branch', () => {
        const vl = (equipmentId: string, svgId: string) => [equipmentId, { equipmentId, svgId } as NodeMeta] as const;
        const nodes = new Map<string, NodeMeta>([vl('VL_400', '12'), vl('VL_225', '34'), vl('VL_OTHER', '56')]);
        const edge = (equipmentId: string, node1: string, node2: string) =>
            [equipmentId, { equipmentId, svgId: `e_${equipmentId}`, node1, node2 } as EdgeMeta] as const;
        const edges = new Map<string, EdgeMeta>([edge('T_CRUA5', '12', '34'), edge('PST_1', '34', '56'), edge('L1', '12', '56')]);
        const opening = (line: string, description: string) =>
            details({ description_unitaire: description, action_topology: { ...topo, lines_or_bus: { [line]: -1 } } });

        it('offers both ends of an opened transformer', () => {
            const t = collectActionTargets('disco_T_CRUA5', opening('T_CRUA5', "Ouverture du transformateur 'CRUA5 - Liaisons'"), nodes, edges);
            expect(t.title).toEqual([{ id: 'T_CRUA5', kind: 'line', role: 'branch' }]);
            expect(t.locations).toEqual([{ id: 'VL_400', kind: 'vl' }, { id: 'VL_225', kind: 'vl' }]);
        });

        it('offers both ends of a tap-changed phase shifter, whatever its id says', () => {
            const t = collectActionTargets('pst_tap_1', details({ action_topology: { ...topo, pst_tap: { PST_1: 3 } } }), nodes, edges);
            expect(t.locations).toEqual([{ id: 'VL_225', kind: 'vl' }, { id: 'VL_OTHER', kind: 'vl' }]);
        });

        it('offers both ends of a plain line opening, like a transformer', () => {
            const t = collectActionTargets('disco_L1', opening('L1', "Ouverture de la ligne 'L1'"), nodes, edges);
            expect(t.title).toEqual([{ id: 'L1', kind: 'line', role: 'branch' }]);
            expect(t.locations).toEqual([{ id: 'VL_400', kind: 'vl' }, { id: 'VL_OTHER', kind: 'vl' }]);
        });

        it('offers the ends of every line of a combined opening, a shared voltage level once', () => {
            const t = collectActionTargets('disco_L1+disco_PST_1', details({
                description_unitaire: "[COMBINED] Ouverture de la ligne 'L1' + Ouverture de la ligne 'PST_1'",
                action_topology: { ...topo, lines_or_bus: { L1: -1, PST_1: -1 } },
            }), nodes, edges);
            expect(t.title.map(x => x.id)).toEqual(['L1', 'PST_1']);
            // L1: 400 / OTHER, PST_1: 225 / OTHER — VL_OTHER named once.
            expect(t.locations).toEqual([
                { id: 'VL_400', kind: 'vl' }, { id: 'VL_OTHER', kind: 'vl' }, { id: 'VL_225', kind: 'vl' },
            ]);
        });

        it('waits for the metadata for a line too', () => {
            const t = collectActionTargets('disco_L1', opening('L1', "Ouverture de la ligne 'L1'"), null, null);
            expect(t.locations).toEqual([]);
        });

        it('waits for the metadata rather than guessing the ends', () => {
            const t = collectActionTargets('disco_T_CRUA5', opening('T_CRUA5', "Ouverture du transformateur 'CRUA5'"), null, null);
            expect(t.locations).toEqual([]);
        });

        it('names a voltage level once when a combined action reaches it twice', () => {
            const t = collectActionTargets('disco_T_CRUA5+user_topo_VL_400_9',
                opening('T_CRUA5', "Ouverture du transformateur 'CRUA5'"), nodes, edges);
            expect(t.locations).toEqual([{ id: 'VL_400', kind: 'vl' }, { id: 'VL_225', kind: 'vl' }]);
        });
    });
});

describe('pendingTitle — a suggestion found, not simulated yet', () => {
    const title = (id: string, over: Partial<ActionDetail>) =>
        pendingTitle(id, { description_unitaire: '', action_topology: topo, ...over }, displayName, null, null).text;

    it('names what the action acts on, as its card will', () => {
        const line = { 'relation_5674501-400': -1 };
        expect(title('disco_relation_5674501-400', { action_topology: { ...topo, lines_or_bus: line, lines_ex_bus: line } }))
            .toBe('Branch - MANDAL71WARAN');
        const shed = { ...topo, loads_p: { 'X_GB_way_1271288345-400': 0 } };
        expect(title('load_shedding_X_GB_way_1271288345-400', { action_topology: shed })).toBe('Exchange - with GB');
        const coupler = { ...topo, switches: { SW_COUPL: true }, voltage_level_id: 'VL_way_1271288345-400' } as ActionDetail['action_topology'];
        expect(title('open_coupler_VL_way_1271288345-400', { action_topology: coupler })).toBe('Coupling - MANDARINS 400kV');
    });

    it('is empty when nothing it acts on is known', () => {
        expect(title('6b1c-uuid', { action_topology: undefined })).toBe('');
    });
});

describe('describeTarget', () => {
    const named = (map: Record<string, string>) => (id: string) => map[id] ?? id;
    const target = (id: string, role: ActionTarget['role'], kind: ActionTarget['kind'] = 'equipment'): ActionTarget => ({ id, kind, role });

    it('puts the type of a coupling, a substation, a branch and a phase shifter before the name', () => {
        const name = named({ VL: 'MANDARINS 400kV', L: 'MANDAL71PEUP5' });
        expect(describeTarget(target('VL', 'coupling', 'vl'), name)).toEqual({ type: 'Coupling', name: 'MANDARINS 400kV' });
        expect(describeTarget(target('VL', 'substation', 'vl'), name)).toEqual({ type: 'Substation', name: 'MANDARINS 400kV' });
        expect(describeTarget(target('L', 'branch', 'line'), name)).toEqual({ type: 'Branch', name: 'MANDAL71PEUP5' });
        expect(describeTarget(target('L', 'phaseShifter', 'line'), name)).toEqual({ type: 'Phase shifter', name: 'MANDAL71PEUP5' });
    });

    it('drops the noun a load name only restates, and reads an exchange as "Exchange - with GB"', () => {
        const name = named({ L1: 'Load — MANDARINS 400kV', L2: 'Piquage RASSUEN', X: 'Exchange with GB' });
        expect(describeTarget(target('L1', 'load'), name)).toEqual({ type: 'Load', name: 'MANDARINS 400kV' });
        expect(describeTarget(target('L2', 'load'), name)).toEqual({ type: 'Load', name: 'Piquage RASSUEN' });
        expect(describeTarget(target('X', 'load'), name)).toEqual({ type: 'Exchange', name: 'with GB' });
    });

    it('says where an exchange lands when its name does (a country landing at several voltage levels)', () => {
        const name = named({ X: 'Exchange with GB — MANDARINS 400kV', Y: 'Exchange with CH — Piquage KEMBS / SIERENTZ 400kV' });
        expect(describeTarget(target('X', 'load'), name)).toEqual({ type: 'Exchange', name: 'with GB at MANDARINS 400kV' });
        expect(describeTarget(target('Y', 'load'), name)).toEqual({ type: 'Exchange', name: 'with CH at Piquage KEMBS / SIERENTZ 400kV' });
    });

    it('types a generator by the carrier its name ends with', () => {
        const name = named({
            S: 'WARANDE 400kV Solar', W: 'LE HAVRE 400kV Wind Offshore', H: 'MALLEMORT 225kV Reservoir',
            P: 'Blayais 1', U: 'Generator — MANDARINS 400kV', R: 'Run-Of-River',
        });
        expect(describeTarget(target('S', 'generator'), name)).toEqual({ type: 'Solar', name: 'WARANDE 400kV' });
        expect(describeTarget(target('W', 'generator'), name)).toEqual({ type: 'Wind Offshore', name: 'LE HAVRE 400kV' });
        expect(describeTarget(target('H', 'generator'), name)).toEqual({ type: 'Reservoir', name: 'MALLEMORT 225kV' });
    });

    it('calls a generator that names no carrier a production', () => {
        const name = named({ P: 'Blayais 1', U: 'Generator — MANDARINS 400kV', R: 'Run-Of-River' });
        expect(describeTarget(target('P', 'generator'), name)).toEqual({ type: 'Production', name: 'Blayais 1' });
        expect(describeTarget(target('U', 'generator'), name)).toEqual({ type: 'Production', name: 'MANDARINS 400kV' });
        // A bare carrier word is the whole name, not a carrier suffix.
        expect(describeTarget(target('R', 'generator'), name)).toEqual({ type: 'Production', name: 'Run-Of-River' });
        expect(describeTarget(target('GEN.PY762', 'generator'), name)).toEqual({ type: 'Production', name: 'GEN.PY762' });
    });
});

describe('actionIdTargets — an action named before it is simulated', () => {
    // The ids of the PyPSA France 225/400 kV grid (OSM-derived) and the
    // names `/api/branches` + `/api/voltage-levels` give them.
    const gridNames: Record<string, string> = {
        ...names,
        'L_way_1271288345-400': 'Load — MANDARINS 400kV',
        'G_way_85203486-400': 'WARANDE 400kV Solar',
        'G_virtual_relation_19874522_0-400': 'Piquage A / B 400kV Wind Onshore',
        'merged_relation_10264161-225_1': 'COUDOL62GARD7',
        'PST_1': 'PST LA PRAZ',
    };
    const gridName = (id: string) => gridNames[id] ?? id;
    const title = (id: string) => actionIdTargets(id, gridName);

    it('reads the element after the recommender prefix, typed by it', () => {
        expect(title('open_coupler_VL_way_1271288345-400')).toEqual([{ id: 'VL_way_1271288345-400', kind: 'vl', role: 'coupling' }]);
        expect(title('disco_merged_relation_10264161-225_1')).toEqual([{ id: 'merged_relation_10264161-225_1', kind: 'line', role: 'branch' }]);
        expect(title('load_shedding_X_GB_way_1271288345-400')).toEqual([{ id: 'X_GB_way_1271288345-400', kind: 'equipment', role: 'load' }]);
        expect(title('curtail_G_virtual_relation_19874522_0-400')).toEqual([{ id: 'G_virtual_relation_19874522_0-400', kind: 'equipment', role: 'generator' }]);
        expect(title('pst_tap_PST_1_inc2')).toEqual([{ id: 'PST_1', kind: 'line', role: 'phaseShifter' }]);
    });

    it('reads a dictionary id without a known prefix by its longest known suffix, typed by the kind of action', () => {
        expect(actionIdTargets('ouverture_relation_5674501-400', gridName, { description: "Ouverture de la ligne 'MANDAL71WARAN'" }))
            .toEqual([{ id: 'relation_5674501-400', kind: 'line', role: 'branch' }]);
        expect(actionIdTargets('coupling_VL_way_1271288345-400', gridName, { type: 'open_coupling' }))
            .toEqual([{ id: 'VL_way_1271288345-400', kind: 'vl', role: 'coupling' }]);
    });

    it('names nothing for an id that holds no element (a catalogue UUID)', () => {
        expect(actionIdTargets('fb2a0db8-20cf-4ef7-940d-22dc59de7d9a', gridName, { description: 'Ouverture OC', type: 'open_line' })).toEqual([]);
    });

    it('reads the generators of an antenna aggregate from the score params', () => {
        const actionScores = {
            renewable_curtailment: {
                scores: { curtail_antenna_WARANDE_1: 0.4 },
                params: { curtail_antenna_WARANDE_1: { gen_names: ['G_way_85203486-400', 'G_virtual_relation_19874522_0-400'], target_p_MW: { 'G_way_85203486-400': 0, 'G_virtual_relation_19874522_0-400': 0 } } },
            },
        };
        expect(actionIdTargets('curtail_antenna_WARANDE_1', gridName, { actionScores }).map(t => t.id))
            .toEqual(['G_way_85203486-400', 'G_virtual_relation_19874522_0-400']);
    });

    it('reads each part of a combined id, and the voltage level of a manual manoeuvre', () => {
        expect(title('disco_merged_relation_10264161-225_1+user_topo_VL_way_1271288345-400_1795338763679')).toEqual([
            { id: 'merged_relation_10264161-225_1', kind: 'line', role: 'branch' },
            { id: 'VL_way_1271288345-400', kind: 'vl', role: 'substation' },
        ]);
    });

    it('classifies a combined part by its own score type, not the catalogue description of the whole', () => {
        const actionScores = { open_coupling: { scores: { 'coupling_VL_way_1271288345-400': 1 } } };
        expect(actionIdTargets('ouverture_relation_5674501-400+coupling_VL_way_1271288345-400', gridName, {
            actionScores, description: "Ouverture de la ligne 'MANDAL71WARAN'",
        })).toEqual([{ id: 'VL_way_1271288345-400', kind: 'vl', role: 'coupling' }]);
    });

    describe('actionTitle', () => {
        it("gives the card's Type - Name title as text", () => {
            expect(actionTitle('open_coupler_VL_way_1271288345-400', gridName)?.text).toBe('Coupling - MANDARINS 400kV');
            expect(actionTitle('load_shedding_X_GB_way_1271288345-400', gridName)?.text).toBe('Exchange - with GB');
            expect(actionTitle('load_shedding_L_way_1271288345-400', gridName)?.text).toBe('Load - MANDARINS 400kV');
            expect(actionTitle('curtail_G_way_85203486-400', gridName)?.text).toBe('Solar - WARANDE 400kV');
            expect(actionTitle('disco_merged_relation_10264161-225_1', gridName)?.text).toBe('Branch - COUDOL62GARD7');
            expect(actionTitle('pst_tap_PST_1_dec3', gridName)?.text).toBe('Phase shifter - PST LA PRAZ');
        });

        it('tells apart the exchanges of one country landing at several voltage levels', () => {
            const exchanges = (id: string) => ({
                'X_GB_way_1271288345-400': 'Exchange with GB — MANDARINS 400kV',
                'X_GB_virtual_relation_19874522_0-400': 'Exchange with GB — Piquage MANDARINS / TUNNEL 400kV',
            } as Record<string, string>)[id] ?? id;
            expect(actionTitle('load_shedding_X_GB_way_1271288345-400', exchanges)?.text)
                .toBe('Exchange - with GB at MANDARINS 400kV');
            expect(actionTitle('load_shedding_X_GB_virtual_relation_19874522_0-400', exchanges)?.text)
                .toBe('Exchange - with GB at Piquage MANDARINS / TUNNEL 400kV');
        });

        it('chains the parts of a combined action', () => {
            expect(actionTitle('disco_merged_relation_10264161-225_1+open_coupler_VL_way_1271288345-400', gridName)?.text)
                .toBe('Branch - COUDOL62GARD7 + Coupling - MANDARINS 400kV');
        });

        it('reads a simulated action from its details, as its card does', () => {
            const simulated = details({
                load_shedding_details: [{ load_name: 'L_way_1271288345-400', voltage_level_id: 'VL_way_1271288345-400', shedded_mw: 10 }],
            } as Partial<ActionDetail>);
            expect(actionTitle('some_dictionary_id', gridName, { details: simulated })?.text).toBe('Load - MANDARINS 400kV');
        });

        it('falls back to the id when the details name nothing', () => {
            expect(actionTitle('open_coupler_VL_way_1271288345-400', gridName, { details: details() })?.text)
                .toBe('Coupling - MANDARINS 400kV');
        });

        it('is null when no element has a name of its own — the id is shown', () => {
            expect(actionTitle('load_shedding_LOAD_1', (id: string) => id)).toBeNull();
            expect(actionTitle('fb2a0db8-20cf-4ef7-940d-22dc59de7d9a', gridName)).toBeNull();
        });

        it('names the pins as the cards are — no raw id in their hover text', () => {
            const named = (id: string) => ({ ...gridNames, 'relation_6691717-225': 'P.ORGL61RQROU' } as Record<string, string>)[id] ?? id;
            const titles = pinTitles(named);
            const coupling = details({
                description_unitaire: "Ouverture du couplage dans le poste 'MANDARINS 400kV'",
                max_rho: 0.6998, max_rho_line: 'relation_6691717-225',
            } as Partial<ActionDetail>);
            expect(titles.simulated('open_coupler_VL_way_1271288345-400', coupling)).toBe(
                "Coupling - MANDARINS 400kV — Ouverture du couplage dans le poste 'MANDARINS 400kV' — max loading 70.0% on P.ORGL61RQROU");
            // An SLD manoeuvre, by the voltage level its id names, typed by what it does.
            expect(titles.simulated('user_topo_VL_way_1271288345-400_1797523196224', coupling))
                .toMatch(/^Coupling - MANDARINS 400kV — /);
            expect(titles.simulated('curtail_G_way_85203486-400', details({
                description_unitaire: 'No description available', max_rho: 1.05, max_rho_line: 'relation_6691717-225',
            } as Partial<ActionDetail>))).toBe('Solar - WARANDE 400kV — max loading 105.0% on P.ORGL61RQROU');
            expect(titles.unsimulated('open_coupler_VL_way_1271288345-400', undefined))
                .toBe('Coupling - MANDARINS 400kV — not yet simulated (double-click to run)');
            // Nothing in it has a name of its own: the id, as the card shows it.
            expect(titles.unsimulated('fb2a0db8-20cf-4ef7-940d-22dc59de7d9a', undefined))
                .toBe('fb2a0db8-20cf-4ef7-940d-22dc59de7d9a — not yet simulated (double-click to run)');
        });

        it('shows two of more than three elements, and lists the rest', () => {
            const many = details({
                curtailment_details: ['G_way_85203486-400', 'G_virtual_relation_19874522_0-400', 'G_3', 'G_4'].map(gen_name => ({
                    gen_name, voltage_level_id: null, curtailed_mw: 1,
                })),
            } as Partial<ActionDetail>);
            const t = actionTitle('curtail_antenna_1', gridName, { details: many });
            expect(t?.text).toBe('Solar - WARANDE 400kV + Wind Onshore - Piquage A / B 400kV +2');
            expect(t?.hidden).toEqual(['G_3', 'G_4']);
        });
    });
});

describe('groupTitleTargets', () => {
    it('lets consecutive elements of one type share its word', () => {
        const t = (id: string): ActionTarget => ({ id, kind: 'line', role: 'branch' });
        const { groups, hidden } = groupTitleTargets([t('relation_5674501-400'), t('L2')], displayName);
        expect(groups).toEqual([{ type: 'Branch', items: [{ target: t('relation_5674501-400'), name: 'MANDAL71WARAN' }, { target: t('L2'), name: 'L2' }] }]);
        expect(hidden).toEqual([]);
    });
});

describe('idTooltip', () => {
    it('gives the id behind a name, nothing when the id is what shows', () => {
        expect(idTooltip('relation_5674501-400', displayName)).toBe('relation_5674501-400');
        expect(idTooltip('L2', displayName)).toBeUndefined();
        expect(idTooltip(null, displayName)).toBeUndefined();
    });
});

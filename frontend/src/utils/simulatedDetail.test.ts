// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect } from 'vitest';
import type { SimulationResult } from '../types';
import { detailOfSimulation } from './simulatedDetail';

describe('detailOfSimulation', () => {
    it('keeps for the card all that the simulation tells of the action, and nothing of the request', () => {
        const card: Omit<SimulationResult, 'action_id' | 'lines_overloaded'> = {
            description_unitaire: 'Load shedding', rho_before: [1.1], rho_after: [0.9], max_rho: 0.9, max_rho_line: 'L1', is_rho_reduction: true,
            is_islanded: false, n_components: 1, disconnected_mw: 0, non_convergence: null,
            lines_overloaded_after: ['L2'], lines_overloaded_after_rho: [1.02],
            loading_evolution: null,
            half_open_overloads: { L2: 14 }, switched_branches: ['L3'],
            action_topology: { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {}, loads_p: { LOAD_A: 12 } },
            load_shedding_details: [{ load_name: 'LOAD_A', voltage_level_id: 'VL', shedded_mw: 12 }],
            curtailment_details: [{ gen_name: 'W', voltage_level_id: 'VL', curtailed_mw: 5 }],
            redispatch_details: [{ gen_name: 'G', voltage_level_id: 'VL', delta_mw: 3, target_mw: 13, direction: 'up' }],
            pst_details: [{ pst_name: 'T', tap_position: 5, low_tap: 0, high_tap: 10 }],
        };
        expect(detailOfSimulation({ ...card, action_id: 'load_shedding_A', lines_overloaded: ['L1'] })).toEqual(card);
    });
});

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type { ActionDetail, SimulationResult } from '../types';

/**
 * The card of an action from its simulation, asked for from its card, a table,
 * a pin or an SLD: every one of them goes through here, so that a card
 * simulated again loses nothing the first one had.
 */
export const detailOfSimulation = (simulated: SimulationResult): ActionDetail => ({
    description_unitaire: simulated.description_unitaire,
    rho_before: simulated.rho_before,
    rho_after: simulated.rho_after,
    max_rho: simulated.max_rho,
    max_rho_line: simulated.max_rho_line,
    is_rho_reduction: simulated.is_rho_reduction,
    is_islanded: simulated.is_islanded,
    n_components: simulated.n_components,
    disconnected_mw: simulated.disconnected_mw,
    non_convergence: simulated.non_convergence,
    lines_overloaded_after: simulated.lines_overloaded_after,
    lines_overloaded_after_rho: simulated.lines_overloaded_after_rho,
    loading_evolution: simulated.loading_evolution,
    half_open_overloads: simulated.half_open_overloads,
    switched_branches: simulated.switched_branches,
    // What the action sets and switches: the diagrams mark every feeder it
    // touches, a combination applies it as it is here, and a later suggestion
    // of the same manoeuvre is told by it (utils/actionTwins).
    action_topology: simulated.action_topology,
    load_shedding_details: simulated.load_shedding_details,
    curtailment_details: simulated.curtailment_details,
    redispatch_details: simulated.redispatch_details,
    pst_details: simulated.pst_details,
});

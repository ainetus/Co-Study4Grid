// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/*
 * Actions applied together. A combination goes by the ids of its actions,
 * sorted and joined with `+`: what the backend calls it, in the results it
 * sends as in the requests it reads. It applies its actions as they are, each
 * with the MW or the tap its own card shows.
 */

import type { ActionDetail, ActionTopology, AnalysisResult, CombinedAction } from '../types';
import { antennaAggregateContent, type AntennaAggregateContent } from './injectionActions';

/** What the Combine Actions window tells of a simulation. */
export type SimulationFeedback = Pick<ActionDetail,
    'max_rho' | 'max_rho_line' | 'is_rho_reduction' | 'is_islanded' | 'disconnected_mw' | 'non_convergence'>;

/** The simulation these details tell of: none while they are only an estimate. */
export const simulationIn = (detail: ActionDetail | undefined): SimulationFeedback | null =>
    (detail && !detail.is_estimated && (detail.rho_after?.length || detail.non_convergence) ? detail : null);

/** The actions of a combination; a single action, alone. */
export const combinedParts = (id: string): string[] => id.split('+').map(part => part.trim());

/** The id of these actions together, each once: a combination among them brings its own. */
export const combinedId = (ids: Iterable<string>): string =>
    [...new Set([...ids].flatMap(combinedParts))].sort().join('+');

/**
 * What each of these actions sets and switches, as its card has it: sent with
 * every simulation or estimate, since the backend may have the action at
 * another MW (a new analysis) or not at all (a reloaded session). A manoeuvre
 * made in the SLD on other actions has no card of its own: theirs together
 * tells it. An antenna aggregate needs to say before it has one: its id names
 * no generator.
 */
export const topologiesOf = (
    parts: readonly string[],
    details: Record<string, ActionDetail> | undefined,
    actionScores: Record<string, object> | undefined,
): Record<string, ActionTopology | AntennaAggregateContent> | null => {
    const together = details?.[combinedId(parts)]?.action_topology?.actions;
    const known = parts.flatMap(part => {
        const topology = details?.[part]?.action_topology ?? together?.[part] ?? antennaAggregateContent(actionScores, part);
        return topology ? [[part, topology]] : [];
    });
    return known.length > 0 ? Object.fromEntries(known) : null;
};

/** The MW and the taps an action sets, in its topology. */
const SETPOINTS = ['loads_p', 'gens_p', 'pst_tap'] as const;

/**
 * What each action of a combination does, in a session saved before the
 * combination told it, when one of them has no card: the others as their card
 * has them, this one the MW and the taps that no card has.
 */
export const actionsWithin = (id: string, details: Record<string, ActionDetail>): Record<string, ActionTopology> | undefined => {
    const cards = combinedParts(id).map(part => [part, details[part]?.action_topology] as const);
    if (cards.every(([, card]) => card)) return undefined;
    const inNoCard = SETPOINTS.map(key => [key, Object.fromEntries(Object.entries(details[id]?.action_topology?.[key] ?? {})
        .filter(([element, value]) => !cards.some(([, card]) => card?.[key]?.[element] === value)))] as const);
    const rest: ActionTopology | undefined = inNoCard.some(([, set]) => Object.keys(set).length > 0)
        ? { lines_ex_bus: {}, lines_or_bus: {}, gens_bus: {}, loads_bus: {}, ...Object.fromEntries(inNoCard) }
        : undefined;
    return Object.fromEntries(cards.flatMap(([part, card]) => {
        const topology = card ?? rest;
        return topology ? [[part, topology]] : [];
    }));
};

/** Whether one of `others` gives each element `topology` sets the same MW or tap; an element none of them sets does not tell. */
export const sameSetpoints = (
    topology: ActionTopology | undefined,
    others: readonly (ActionTopology | undefined)[],
): boolean => SETPOINTS.every(key => Object.entries(topology?.[key] ?? {}).every(([element, value]) => {
    const set = others.flatMap(other => other?.[key]?.[element] ?? []);
    return set.length === 0 || set.some(other => Math.abs(other - value) < 1e-3);
}));

/** Whether a combination was simulated with its actions as they are now, none at another MW or tap since. */
export const stillHolds = (id: string, details: Record<string, ActionDetail>): boolean => {
    const together = details[id]?.action_topology;
    return combinedParts(id).every(part => sameSetpoints(details[part]?.action_topology, [together?.actions?.[part] ?? together]));
};

/** The elements whose MW, or tap, a card gives. */
const GIVEN = {
    mw: (card: ActionDetail | undefined): string[] => [
        ...(card?.load_shedding_details ?? []).map(d => d.load_name),
        ...(card?.curtailment_details ?? []).map(d => d.gen_name),
        ...(card?.redispatch_details ?? []).map(d => d.gen_name),
    ],
    tap: (card: ActionDetail | undefined): string[] => (card?.pst_details ?? []).map(d => d.pst_name),
};

/**
 * The action whose MW, or tap, is set from the card of a combination: the one
 * that sets all the card gives. Of several that set one element, that is the
 * last, applied over the others. None when they are several: each is set on
 * its own card.
 */
export const setpointOwner = (id: string, what: keyof typeof GIVEN, details: Record<string, ActionDetail>): string | null => {
    const parts = combinedParts(id).sort();
    if (parts.length === 1) return parts[0];
    const together = details[id]?.action_topology?.actions;
    const sets = (part: string, element: string) => (details[part]
        ? GIVEN[what](details[part]).includes(element)
        : SETPOINTS.some(key => together?.[part]?.[key]?.[element] !== undefined));
    const owners = new Set(GIVEN[what](details[id]).map(element => parts.filter(part => sets(part, element)).at(-1)));
    return owners.size === 1 ? [...owners][0] ?? null : null;
};

const numbers = new WeakMap<object, number>();
let lastNumber = 0;

/** A number of its own for each object: what a key tells two of them apart by. */
export const numberOf = (object: object | null | undefined): number => {
    if (!object) return 0;
    let number = numbers.get(object);
    if (number === undefined) {
        lastNumber += 1;
        number = lastNumber;
        numbers.set(object, number);
    }
    return number;
};

/**
 * These actions as they are simulated now: another string once one of them is
 * simulated again, with another MW or tap, when what was found of them together
 * no longer holds. Each simulation brings loadings of its own, which a copy of
 * the action (a starred one) keeps.
 */
export const simulatedAs = (parts: readonly string[], details: Record<string, ActionDetail>): string =>
    parts.map(part => `${part}@${numberOf(details[part]?.rho_after ?? details[part])}`).join('+');

/**
 * The estimates of an analysis once an action is no longer as it was `before`:
 * at another MW or tap, those it is part of are to be asked again.
 */
export const outdatedBy = (
    actionId: string,
    now: ActionDetail,
    before: ActionDetail | undefined,
    combined: AnalysisResult['combined_actions'],
): AnalysisResult['combined_actions'] => {
    const unchanged = !!before?.action_topology && sameSetpoints(now.action_topology, [before.action_topology]);
    const ids = unchanged ? [] : Object.keys(combined ?? {}).filter(id => combinedParts(id).includes(actionId));
    if (!combined || ids.length === 0) return combined;
    return { ...combined, ...Object.fromEntries(ids.map(id => [id, { ...combined[id], outdated: true }])) };
};

/** Why actions cannot be estimated together, their ids read by name. */
export const namedRefusal = (refusal: string, parts: readonly string[], nameOf: (id: string) => string): string =>
    parts.reduce((text, id) => text.replaceAll(`'${id}'`, () => `“${nameOf(id)}”`), refusal);

/** An estimate that could not be asked for: said in place of the figures. */
export const notEstimated = (parts: readonly string[], error: string): CombinedAction => ({ action_ids: [...parts], error });

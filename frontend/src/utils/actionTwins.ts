// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/*
 * Suggestions that repeat an action the operator already simulated.
 *
 * The operator's manoeuvre and a recommender's suggestion can be one
 * action under two ids: opening the coupling breaker of MANDARINS 400kV
 * in the SLD mints ``user_topo_VL_way_1271288345-400_<ts>``, the
 * catalogue calls the same manoeuvre ``open_coupler_VL_way_1271288345-400``.
 * Comparing ids misses them, so the actions are compared on what they
 * do to the grid — their ``action_topology``. A suggestion that repeats
 * the operator's action gets no card (nor pin) of its own: the
 * operator's card stands for both, tagged "also suggested by <model>".
 *
 * Derived from the result on every render, never stored: it holds in
 * either order (the operator's action first, or the suggestion), and
 * after a session reload.
 */

import type { ActionDetail, ActionTopology } from '../types';

/** The topology fields that state an effect — ``voltage_level_id`` only says where. */
const EFFECT_FIELDS = [
    'switches', 'lines_or_bus', 'lines_ex_bus', 'gens_bus', 'loads_bus', 'substations',
    'pst_tap', 'loads_p', 'gens_p',
] as const satisfies readonly (keyof ActionTopology)[];

/**
 * Bus assignments a switch action carries as a consequence of its
 * switches: the recommender reports the branches a coupling opening
 * moves to bus 2, the SLD edit only the breaker it opens.
 */
const SWITCH_DERIVED = new Set<string>(['lines_or_bus', 'lines_ex_bus', 'gens_bus', 'loads_bus', 'substations']);

const isNonEmpty = (value: unknown): boolean =>
    value != null && typeof value === 'object' && Object.keys(value).length > 0;

/** A value with sorted keys and rounded numbers (setpoints in MW), so equal effects stringify alike. */
const canonical = (value: unknown): unknown => {
    if (typeof value === 'number') return Math.round(value * 1000) / 1000;
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, v]) => [k, canonical(v)]));
    }
    return value;
};

/**
 * What an action does to the grid, as a comparable key; ``null`` when
 * its details don't say (no topology), so it is never matched. A switch
 * action reads by its switches (open = ``true``) and setpoints, without
 * the bus assignments that follow from them.
 */
export const actionEffectKey = (details: ActionDetail | undefined): string | null => {
    const topo = details?.action_topology;
    if (!topo) return null;
    const bySwitches = isNonEmpty(topo.switches);
    const effect: [string, unknown][] = [];
    for (const field of EFFECT_FIELDS) {
        if (bySwitches && SWITCH_DERIVED.has(field)) continue;
        const value = topo[field];
        if (!value || !isNonEmpty(value)) continue;
        effect.push([field, field === 'switches'
            ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeof v === 'number' ? v !== 0 : v]))
            : value]);
    }
    return effect.length > 0 ? JSON.stringify(canonical(Object.fromEntries(effect))) : null;
};

export interface ActionTwins {
    /** A suggestion that repeats an action the operator simulated: its id → that action's id. */
    repeats: ReadonlyMap<string, string>;
    /** An action the operator simulated that a model also suggested: its id → that model's id. */
    alsoSuggestedBy: ReadonlyMap<string, string>;
}

export const NO_TWINS: ActionTwins = { repeats: new Map(), alsoSuggestedBy: new Map() };

/**
 * The operator's actions (``origin === 'user'``) a model also suggested,
 * and the suggestions that repeat them. ``suggestedIds`` are the ids the
 * last analysis emitted: one of them that IS the operator's id (a first
 * guess the model re-emits) already shares its card — it is only tagged.
 * Combined actions (``a+b``) are left out.
 */
export const findActionTwins = (
    actions: Readonly<Record<string, ActionDetail>> | undefined,
    suggestedIds: ReadonlySet<string>,
    activeModel: string | undefined,
): ActionTwins => {
    if (!actions) return NO_TWINS;
    const model = activeModel || 'expert';
    const userByEffect = new Map<string, string>();
    const alsoSuggestedBy = new Map<string, string>();
    for (const [id, details] of Object.entries(actions)) {
        if (details.origin !== 'user' || id.includes('+')) continue;
        if (suggestedIds.has(id)) alsoSuggestedBy.set(id, model);
        const key = actionEffectKey(details);
        if (key !== null && !userByEffect.has(key)) userByEffect.set(key, id);
    }
    const repeats = new Map<string, string>();
    if (userByEffect.size > 0) {
        for (const [id, details] of Object.entries(actions)) {
            if (details.origin === 'user' || id.includes('+')) continue;
            const key = actionEffectKey(details);
            const userId = key === null ? undefined : userByEffect.get(key);
            if (userId === undefined) continue;
            repeats.set(id, userId);
            if (!alsoSuggestedBy.has(userId)) alsoSuggestedBy.set(userId, details.origin || model);
        }
    }
    return repeats.size === 0 && alsoSuggestedBy.size === 0 ? NO_TWINS : { repeats, alsoSuggestedBy };
};

/** The suggestions each operator action stands for, in ``repeats`` order. */
export const repeatsByAction = (twins: ActionTwins): { userId: string; suggestionIds: string[] }[] => {
    const byAction = new Map<string, string[]>();
    for (const [suggestionId, userId] of twins.repeats) {
        byAction.set(userId, [...(byAction.get(userId) ?? []), suggestionId]);
    }
    return [...byAction].map(([userId, suggestionIds]) => ({ userId, suggestionIds }));
};

/** ``actions`` without the suggestions that repeat the operator's (the same object when there are none). */
export const withoutRepeats = <T extends Readonly<Record<string, ActionDetail>> | undefined>(
    actions: T,
    twins: ActionTwins,
): T => {
    if (!actions || twins.repeats.size === 0) return actions;
    return Object.fromEntries(Object.entries(actions).filter(([id]) => !twins.repeats.has(id))) as T;
};

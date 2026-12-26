// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/**
 * What an action card names, in the names the operator sees: the elements
 * the action acts on (its title), where its injections sit (its location
 * chips), and its description with every known id read by its name.
 *
 * The raw ids stay what the backend, the session file and the interaction
 * log carry — this is display only (see docs/features/action-card.md).
 */

import type { ActionDetail, EdgeMeta, NodeMeta } from '../types';
import { classifyActionType, classifyActionTypes, type ActionTypeKind } from './actionTypes';
import { antennaAggregateContent } from './injectionActions';
import { getActionTargetLines, getActionTargetVoltageLevels, isCouplingAction } from './svgUtils';
import type { PendingSuggestion } from './suggestionMerge';
import { manualActionVoltageLevel } from './svg/highlights';
import { buildUnsimulatedPinTitle, formatPinTitle, type PinTitleOf, type UnsimulatedPinTitleOf } from './svg/actionPinData';

export { manualActionVoltageLevel };

/** What an element a card names is — the type word its title starts with. */
export type TargetRole = 'coupling' | 'substation' | 'branch' | 'phaseShifter' | 'load' | 'generator';

/** One element a card names: a voltage level (double-click opens its SLD),
 *  a line, or another piece of equipment (generator / load). */
export interface ActionTarget {
    id: string;
    kind: 'vl' | 'line' | 'equipment';
    role: TargetRole;
}

/** A voltage level the card offers as an SLD chip. */
export interface ActionLocation {
    id: string;
    kind: 'vl';
}

export interface ActionTargets {
    /** What the action acts on — the card title. */
    title: ActionTarget[];
    /** The voltage levels the card offers as SLD chips, on its viewing
     *  (unfolded) form, at the end of its description: where its injections
     *  sit (shed loads, curtailed / redispatched generators), the voltage
     *  levels the title names (coupling, manoeuvre) and the two ends of each
     *  branch (line, transformer, phase shifter) the action opens, closes or
     *  tap-changes. */
    locations: ActionLocation[];
}

/** An element as a title reads it: ``<type> - <name>``. */
export interface TargetLabel {
    type: string;
    name: string;
}

/** The carriers the PyPSA-EUR pipeline names its generators after
 *  (``<voltage level> <carrier>`` — ``MANDARINS 400kV Solar``). */
const CARRIER_SUFFIX = new RegExp(
    '^(.+?)\\s+(Nuclear|Lignite|Hard Coal|Natural Gas|Oil|Run-Of-River|Reservoir|Pumped Storage|'
    + 'Wind Onshore|Wind Offshore|Solar|Biomass|Waste|Storage|Other)$',
);
/** The fallback names the backend gives a generator / load that has none
 *  (``Load — MANDARINS 400kV``, see ``element_names.injection_display_name``). */
const INJECTION_NOUN_PREFIX = /^(?:Load|Generator)\s+[—-]\s+/;
/** An exchange load — ``Exchange with GB``, or ``Exchange with GB —
 *  MANDARINS 400kV`` when the country lands at several voltage levels
 *  (``equipment_names.injection_names``). */
const EXCHANGE_NAME = /^Exchange\s+(with\s+.+?)(?:\s+—\s+(.+))?$/;

const TYPE_WORDS: Record<Exclude<TargetRole, 'load' | 'generator'>, string> = {
    coupling: 'Coupling',
    substation: 'Substation',
    branch: 'Branch',
    phaseShifter: 'Phase shifter',
};

/**
 * One convention for every card title — the kind of element first, then the
 * name or location after a dash: ``Coupling - MANDARINS 400kV``,
 * ``Branch - MANDAL71PEUP5``, ``Load - MANDARINS 400kV``, ``Solar -
 * WARANDE 400kV``, ``Exchange - with GB at MANDARINS 400kV``, ``Production -
 * Blayais 1``. A generator is typed by the carrier its name ends with,
 * ``Production`` when it names none; a load / generator name that only
 * restates the type (``Load — …``) drops it; an exchange says where it
 * lands when its name does.
 */
export const describeTarget = (t: ActionTarget, displayName: (id: string) => string): TargetLabel => {
    const name = displayName(t.id);
    if (t.role === 'load') {
        const exchange = EXCHANGE_NAME.exec(name);
        if (exchange) return { type: 'Exchange', name: exchange[2] ? `${exchange[1]} at ${exchange[2]}` : exchange[1] };
        return { type: 'Load', name: name.replace(INJECTION_NOUN_PREFIX, '') || name };
    }
    if (t.role === 'generator') {
        const bare = name.replace(INJECTION_NOUN_PREFIX, '') || name;
        const carrier = CARRIER_SUFFIX.exec(bare);
        return carrier ? { type: carrier[2], name: carrier[1] } : { type: 'Production', name: bare };
    }
    return { type: TYPE_WORDS[t.role], name };
};

/** Elements of one type word in a title, in order (``Load - A, B``). */
export interface TitleGroup {
    type: string;
    items: { target: ActionTarget; name: string }[];
}

/**
 * The groups a title reads: past three elements only the first two show
 * (``hidden`` holds the rest, read ``+N``); consecutive elements of one type
 * share its word.
 */
export const groupTitleTargets = (
    title: ActionTarget[],
    displayName: (id: string) => string,
): { groups: TitleGroup[]; hidden: ActionTarget[] } => {
    const shown = title.length > 3 ? title.slice(0, 2) : title;
    const groups: TitleGroup[] = [];
    shown.forEach(target => {
        const { type, name } = describeTarget(target, displayName);
        const last = groups[groups.length - 1];
        if (last && last.type === type) last.items.push({ target, name });
        else groups.push({ type, items: [{ target, name }] });
    });
    return { groups, hidden: title.slice(shown.length) };
};

/** An element id token: anything between blanks, quotes, brackets and
 *  separators (ids carry `_`, `-`, `.`, `/`). */
const ID_TOKEN = /[^\s'"(),:;+[\]]+/g;

/**
 * ``text`` with every token that is a known element id replaced by its
 * display name — ``Effacement 'X_GB_way_1271288345-400' ('VL_way_…')`` reads
 * ``Effacement 'Exchange with GB' ('MANDARINS 400kV')``. Unknown tokens
 * (words, switch ids, numbers) stay as they are.
 */
export const humanizeIds = (text: string, displayName: (id: string) => string): string =>
    text.replace(ID_TOKEN, token => displayName(token));

/** The id behind a name on screen, for its tooltip — ``undefined`` when
 *  the element has no name of its own (the id is what shows). */
export const idTooltip = (id: string | null | undefined, displayName: (id: string) => string): string | undefined =>
    (id && displayName(id) !== id ? id : undefined);

const uniquePush = (list: ActionTarget[], seen: Set<string>, id: string | null | undefined, kind: ActionTarget['kind'], role: TargetRole) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    list.push({ id, kind, role });
};

// svgId → voltage-level node, built once per metadata index (an edge names
// its two ends by svgId, the index is keyed by voltage-level id).
const nodesBySvgIdCache = new WeakMap<Map<string, NodeMeta>, Map<string, NodeMeta>>();
const nodesBySvgId = (nodes: Map<string, NodeMeta>): Map<string, NodeMeta> => {
    let index = nodesBySvgIdCache.get(nodes);
    if (!index) {
        index = new Map();
        nodes.forEach(n => index!.set(n.svgId, n));
        nodesBySvgIdCache.set(nodes, index);
    }
    return index;
};

/** The voltage levels at the two ends of a branch (line / transformer / PST):
 *  the SLDs the operator opens next. */
const branchVoltageLevels = (edge: EdgeMeta | undefined, nodes: Map<string, NodeMeta>): string[] => {
    if (!edge) return [];
    const bySvgId = nodesBySvgId(nodes);
    return [edge.node1, edge.node2]
        .map(ref => (bySvgId.get(ref) ?? nodes.get(ref))?.equipmentId)
        .filter((vl): vl is string => !!vl);
};

/**
 * The elements an action card names. The title holds what the action acts
 * on — shed loads, curtailed / redispatched generators, opened / closed /
 * tap-changed lines, coupled or manoeuvred voltage levels — and the
 * location chips the voltage levels its injections sit in. Every name
 * appears once; the metadata indexes (``null`` before the N-1 diagram
 * arrives) only refine the voltage levels and lines found.
 */
export const collectActionTargets = (
    id: string,
    details: ActionDetail,
    nodesByEquipmentId: Map<string, NodeMeta> | null,
    edgesByEquipmentId: Map<string, EdgeMeta> | null,
): ActionTargets => {
    const title: ActionTarget[] = [];
    const locations: ActionLocation[] = [];
    const seen = new Set<string>();

    const injectionVls = new Set<string>();
    const injections: { name: string; role: TargetRole }[] = [];
    details.load_shedding_details?.forEach(d => { injections.push({ name: d.load_name, role: 'load' }); if (d.voltage_level_id) injectionVls.add(d.voltage_level_id); });
    details.curtailment_details?.forEach(d => { injections.push({ name: d.gen_name, role: 'generator' }); if (d.voltage_level_id) injectionVls.add(d.voltage_level_id); });
    details.redispatch_details?.forEach(d => { injections.push({ name: d.gen_name, role: 'generator' }); if (d.voltage_level_id) injectionVls.add(d.voltage_level_id); });
    injections.forEach(({ name, role }) => uniquePush(title, seen, name, 'equipment', role));

    const isCoupling = isCouplingAction(id, details.description_unitaire);
    const topo = details.action_topology;
    const lines = edgesByEquipmentId
        ? getActionTargetLines(details, id, edgesByEquipmentId)
        : Array.from(new Set([
            ...(isCoupling ? [] : Object.keys(topo?.lines_ex_bus || {})),
            ...(isCoupling ? [] : Object.keys(topo?.lines_or_bus || {})),
            ...Object.keys(topo?.pst_tap || {}),
        ]));
    const pstLines = new Set(Object.keys(topo?.pst_tap || {}));
    lines.forEach(line => uniquePush(title, seen, line, 'line', pstLines.has(line) ? 'phaseShifter' : 'branch'));

    // Backend VL hint (switch-based dictionary actions), the voltage level a
    // manual manoeuvre was built on, then whatever the metadata resolves.
    const vls: string[] = [];
    const hint = (topo as { voltage_level_id?: string } | undefined)?.voltage_level_id;
    if (hint) vls.push(hint);
    id.split('+').forEach(part => { const vl = manualActionVoltageLevel(part); if (vl) vls.push(vl); });
    if (nodesByEquipmentId) vls.push(...getActionTargetVoltageLevels(details, id, nodesByEquipmentId));
    // A voltage level the title names is a coupling when the action opens /
    // closes one, else a substation the operator manoeuvred.
    const kinds = classifyActionTypes(id, details.description_unitaire, null);
    const vlRole: TargetRole = isCoupling || kinds.has('open') || kinds.has('close') ? 'coupling' : 'substation';
    vls.filter(vl => !injectionVls.has(vl)).forEach(vl => uniquePush(title, seen, vl, 'vl', vlRole));

    // The SLD chips: the injections' voltage levels, then the ones the title
    // names (the title link only underlines on hover — the chip is the
    // visible way into the SLD), then the two ends of every branch the title
    // names — line, transformer or PST.
    const seenLocation = new Set<string>();
    const addLocation = (vl: string) => {
        if (seenLocation.has(vl)) return;
        seenLocation.add(vl);
        locations.push({ id: vl, kind: 'vl' });
    };
    injectionVls.forEach(addLocation);
    title.filter(t => t.kind === 'vl').forEach(t => addLocation(t.id));
    if (nodesByEquipmentId && edgesByEquipmentId) {
        title.filter(t => t.kind === 'line').forEach(t =>
            branchVoltageLevels(edgesByEquipmentId.get(t.id), nodesByEquipmentId).forEach(addLocation));
    }

    if (title.length === 0) {
        [...Object.keys(topo?.gens_bus || {}), ...Object.keys(topo?.gens_p || {})]
            .forEach(eq => uniquePush(title, seen, eq, 'equipment', 'generator'));
        [...Object.keys(topo?.loads_bus || {}), ...Object.keys(topo?.loads_p || {})]
            .forEach(eq => uniquePush(title, seen, eq, 'equipment', 'load'));
    }
    return { title, locations };
};

/** What the analysis and the catalogue tell about an action that may not
 *  be simulated yet — enough to name it in a table (Manual Selection,
 *  Combine Actions). */
export interface ActionTitleSources {
    /** Its details, once it has been simulated. */
    details?: ActionDetail | null;
    /** The analysis' ``action_scores``: the action's score type, and the
     *  generators of an evacuation-antenna aggregate (whose id names the
     *  antenna, not a generator). */
    actionScores?: Record<string, object> | null;
    /** Its type and description — a catalogue row's (``/api/actions``) or
     *  the score table it sits in. */
    type?: string | null;
    description?: string | null;
}

/** The recommender's action-id templates, ``<prefix><element id>``. */
const ID_PREFIXES: readonly [string, ActionTarget['kind'], TargetRole][] = [
    ['open_coupler_', 'vl', 'coupling'],
    ['close_coupler_', 'vl', 'coupling'],
    ['disco_', 'line', 'branch'],
    ['reco_', 'line', 'branch'],
    ['pst_tap_', 'line', 'phaseShifter'],
    ['load_shedding_', 'equipment', 'load'],
    ['curtail_', 'equipment', 'generator'],
    ['redispatch_', 'equipment', 'generator'],
];

const KIND_TARGETS: Record<ActionTypeKind, [ActionTarget['kind'], TargetRole]> = {
    open: ['vl', 'coupling'],
    close: ['vl', 'coupling'],
    disco: ['line', 'branch'],
    reco: ['line', 'branch'],
    pst: ['line', 'phaseShifter'],
    ls: ['equipment', 'load'],
    rc: ['equipment', 'generator'],
    redispatch: ['equipment', 'generator'],
};

const scoreTypeOf = (actionScores: Record<string, object> | null | undefined, actionId: string): string | null => {
    for (const [type, data] of Object.entries(actionScores ?? {})) {
        const scores = (data as { scores?: object }).scores;
        if (scores && actionId in scores) return type;
    }
    return null;
};

/** The longest ``_``-suffix of ``text`` the name map knows (``text`` itself
 *  first): ``open_coupler_VL_way_1-400`` → ``VL_way_1-400``. */
const longestKnownSuffix = (text: string, displayName: (id: string) => string): string | null => {
    const tokens = text.split('_');
    for (let i = 0; i < tokens.length; i++) {
        const candidate = tokens.slice(i).join('_');
        if (displayName(candidate) !== candidate) return candidate;
    }
    return null;
};

/**
 * What an action acts on, read from its id — for an action not simulated
 * yet. Per ``+`` part: the voltage level of a manual manoeuvre, the
 * generators of an antenna aggregate, the element after a recommender
 * prefix (``disco_<line>``, ``open_coupler_<voltage level>``,
 * ``load_shedding_<load>``, ``curtail_<generator>``, ``pst_tap_<pst>_inc2``),
 * else the longest suffix of the id the name map knows, typed by the kind
 * of action. An id that names nothing (a catalogue UUID) gives no target.
 */
export const actionIdTargets = (
    id: string,
    displayName: (id: string) => string,
    sources: ActionTitleSources = {},
): ActionTarget[] => {
    const title: ActionTarget[] = [];
    const seen = new Set<string>();
    const parts = id.split('+').map(p => p.trim()).filter(Boolean);
    parts.forEach(part => {
        const vl = manualActionVoltageLevel(part);
        if (vl) {
            uniquePush(title, seen, vl, 'vl', 'substation');
            return;
        }
        const aggregate = antennaAggregateContent(sources.actionScores, part);
        if (aggregate) {
            Object.keys(aggregate.gens_p).forEach(gen => uniquePush(title, seen, gen, 'equipment', 'generator'));
            return;
        }
        const bare = part.replace(/_(?:inc|dec)\d+$/, '');
        const prefix = ID_PREFIXES.find(([p]) => bare.startsWith(p) && bare.length > p.length);
        if (prefix) {
            const rest = bare.slice(prefix[0].length);
            uniquePush(title, seen, longestKnownSuffix(rest, displayName) ?? rest, prefix[1], prefix[2]);
            return;
        }
        // The catalogue's type / description describe the whole action, so
        // they only classify a single one.
        const single = parts.length === 1;
        const kind = classifyActionType(
            part,
            single ? sources.description : null,
            (single ? sources.type : null) ?? scoreTypeOf(sources.actionScores, part),
        );
        const element = kind !== 'unknown' ? longestKnownSuffix(bare, displayName) : null;
        if (kind !== 'unknown' && element) uniquePush(title, seen, element, ...KIND_TARGETS[kind]);
    });
    return title;
};

/** An action's title as text, for the tables that list actions. */
export interface ActionTitle {
    /** ``Coupling - MANDARINS 400kV``; a combined action chains its parts
     *  (``Branch - A + Coupling - B``), past three elements ``+N``. */
    text: string;
    /** The names the ``+N`` stands for. */
    hidden: string[];
}

const titleText = (id: string, targets: ActionTarget[], displayName: (id: string) => string): ActionTitle => {
    const { groups, hidden } = groupTitleTargets(targets, displayName);
    const sep = id.includes('+') ? ' + ' : ', ';
    const text = groups.map(g => `${g.type} - ${g.items.map(i => i.name).join(sep)}`).join(' + ')
        + (hidden.length > 0 ? ` +${hidden.length}` : '');
    return { text, hidden: hidden.map(t => displayName(t.id)) };
};

/** The title the card of a suggestion will have once it is simulated; empty
 *  when nothing it acts on is known. */
export const pendingTitle = (
    id: string,
    found: PendingSuggestion,
    displayName: (id: string) => string,
    nodesByEquipmentId: Map<string, NodeMeta> | null,
    edgesByEquipmentId: Map<string, EdgeMeta> | null,
): ActionTitle => titleText(
    id, collectActionTargets(id, found as ActionDetail, nodesByEquipmentId, edgesByEquipmentId).title, displayName);

/**
 * The title an action card gives an action — from its details once it has
 * been simulated (``collectActionTargets``), else from its id
 * (``actionIdTargets``) — as text. ``null`` when no element it acts on has
 * a name of its own (a catalogue UUID, a grid without names): ``Load -
 * LOAD_1`` would only restate the id, so the caller shows the id.
 */
export const actionTitle = (
    id: string,
    displayName: (id: string) => string,
    sources: ActionTitleSources = {},
): ActionTitle | null => {
    const fromDetails = sources.details ? collectActionTargets(id, sources.details, null, null).title : [];
    const targets = fromDetails.length > 0 ? fromDetails : actionIdTargets(id, displayName, sources);
    if (!targets.some(t => displayName(t.id) !== t.id)) return null;
    return titleText(id, targets, displayName);
};

/**
 * The pins' hover texts, naming an action as its card does: its title
 * (``Coupling - MANDARINS 400kV``, the id when nothing in it has a name),
 * the description with ids read by name, the max loading's line by name.
 * The raw id stays on the card (tooltip, copy button).
 */
export const pinTitles = (displayName: (id: string) => string): {
    simulated: PinTitleOf;
    unsimulated: UnsimulatedPinTitleOf;
} => ({
    simulated: (id, details) => formatPinTitle(actionTitle(id, displayName, { details })?.text ?? id, {
        ...details,
        // The backend's placeholder, which the card leaves out too.
        description_unitaire: details.description_unitaire && details.description_unitaire !== 'No description available'
            ? humanizeIds(details.description_unitaire, displayName)
            : '',
        max_rho_line: details.max_rho_line ? displayName(details.max_rho_line) : details.max_rho_line,
    }),
    unsimulated: (id, info) => buildUnsimulatedPinTitle(actionTitle(id, displayName, { type: info?.type })?.text ?? id, info),
});

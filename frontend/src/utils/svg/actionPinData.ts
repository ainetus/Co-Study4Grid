// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

/*
 * Action-overview pin DATA builders — pure functions, no DOM access.
 *
 * Separated from `actionPinRender.ts` so the severity palette, anchor
 * resolution, and pin descriptor construction can be tested without
 * jsdom.
 */

import type {
    ActionDetail,
    ActionSeverityCategory,
    MetadataIndex,
    NodeMeta,
    UnsimulatedActionScoreInfo,
} from '../../types';
import { pinColors, pinColorsDimmed, pinColorsHighlighted } from '../../styles/tokens';
import { getActionTargetLines, getActionTargetVoltageLevels } from './highlights';
import { combinedPinLinks } from './pinGlyph';

export interface ActionPinInfo {
    id: string;
    x: number;
    y: number;
    severity: 'green' | 'orange' | 'red' | 'grey';
    label: string;
    title: string;
    /**
     * When true this pin represents an action from the scored table
     * that has NOT yet been simulated. Rendered with a dashed outline
     * and reduced opacity, and double-clicking it kicks off a manual
     * simulation (the same code path as the Manual Selection dropdown).
     */
    unsimulated?: boolean;
    /**
     * When true this pin was filtered out by the overview header
     * filter but kept visible because a passing combined action
     * references it. Rendered with reduced opacity so it reads as
     * a context pin rather than a first-class action.
     */
    dimmedByFilter?: boolean;
}

/** The pin of actions simulated together, amid theirs. */
export interface CombinedPinInfo {
    /** The combination's id: its actions joined with `+`. */
    id: string;
    actionIds: string[];
    x: number;
    y: number;
    /** From the pins of its actions to its own (path data). */
    links: string[];
    /** Max loading after combined application. */
    label: string;
    title: string;
    severity: ActionPinInfo['severity'];
}

/**
 * A pin's hover text from its action. The builders default to the raw
 * ids (``formatPinTitle`` / ``buildUnsimulatedPinTitle``); the views
 * pass ``actionLabels.pinTitles`` to name the action as its card does.
 */
export type PinTitleOf = (id: string, details: ActionDetail) => string;
export type UnsimulatedPinTitleOf = (id: string, info: UnsimulatedActionScoreInfo | undefined) => string;

export const severityFill: Record<ActionPinInfo['severity'], string> = pinColors;

/**
 * Dimmed fill colours for rejected actions — each severity hue is
 * shifted toward grey and lowered in saturation so the pin recedes
 * visually while still being colour-identifiable.
 */
export const severityFillDimmed: Record<ActionPinInfo['severity'], string> = pinColorsDimmed;

/**
 * Highlighted (selected) fill colours — slightly more vivid/brighter
 * versions of the severity palette so the pin stands out.
 */
export const severityFillHighlighted: Record<ActionPinInfo['severity'], string> = pinColorsHighlighted;

export const computeActionSeverity = (
    details: ActionDetail,
    monitoringFactor: number,
): ActionPinInfo['severity'] => {
    if (details.non_convergence || details.is_islanded) return 'grey';
    if (details.max_rho == null) {
        return details.is_rho_reduction ? 'green' : 'red';
    }
    if (details.max_rho > monitoringFactor) return 'red';
    if (details.max_rho > monitoringFactor - 0.05) return 'orange';
    return 'green';
};

/**
 * Predicate used by both the overview (pin visibility) and the sidebar
 * ActionFeed (card visibility) to decide whether an action passes the
 * active category + threshold filters.
 *
 * - `categoryEnabled` controls the four severity buckets (green / orange
 *   / red / grey); if the action's bucket is disabled, it is hidden.
 * - `threshold` is a max-loading cap: actions whose `max_rho` is
 *   **strictly greater** than the threshold are hidden. Actions with a
 *   null `max_rho` (divergent / islanded — all in the 'grey' bucket)
 *   bypass the threshold so the operator keeps seeing non-numeric
 *   outcomes when the grey category is enabled.
 * - An action the operator played by hand (`is_manual`) is never hidden:
 *   the filter trims the recommendations, and a simulation they just ran
 *   must show up whatever it did (a 165 % overload past the 150 % cap
 *   used to leave them with no card and no way to ask for suggestions).
 */
export const actionPassesOverviewFilter = (
    details: ActionDetail,
    monitoringFactor: number,
    categoryEnabled: Record<ActionSeverityCategory, boolean>,
    threshold: number,
): boolean => {
    if (details.is_manual) return true;
    const severity = computeActionSeverity(details, monitoringFactor);
    if (!categoryEnabled[severity]) return false;
    if (details.max_rho != null && details.max_rho > threshold) return false;
    return true;
};

/**
 * Format the loading label shown on the pin body.
 *
 * Exported so tests can pin the exact string contract: percentage,
 * "DIV" on divergence, "ISL" on islanding, or em-dash otherwise.
 */
export const formatPinLabel = (details: ActionDetail): string => {
    if (details.max_rho != null) return `${(details.max_rho * 100).toFixed(0)}%`;
    if (details.non_convergence) return 'DIV';
    if (details.is_islanded) return 'ISL';
    return '\u2014';
};

/**
 * Build the human-readable title (tooltip) shown on hover. The `idLabel`
 * is the pin id as the user thinks of it (e.g. "a+b" for combined).
 */
export const formatPinTitle = (idLabel: string, details: ActionDetail): string => {
    const parts = [
        idLabel,
        details.description_unitaire,
        details.max_rho != null
            ? `max loading ${(details.max_rho * 100).toFixed(1)}%${details.max_rho_line ? ` on ${details.max_rho_line}` : ''}`
            : details.non_convergence
                ? 'load-flow divergent'
                : details.is_islanded
                    ? 'islanding'
                    : '',
    ];
    return parts.filter(Boolean).join(' \u2014 ');
};

/**
 * Resolve an action to a point on the NAD background.
 *
 * For line / PST actions we take the midpoint of the edge; for
 * nodal actions we take the voltage-level node position. Returns
 * null when no impacted asset can be located — the pin is then
 * silently skipped.
 */
export const resolveActionAnchor = (
    actionId: string,
    details: ActionDetail,
    metaIndex: MetadataIndex,
): { x: number; y: number } | null => {
    const { nodesByEquipmentId, nodesBySvgId, edgesByEquipmentId } = metaIndex;

    const lookupNode = (nodeRef: unknown): NodeMeta | undefined => {
        if (typeof nodeRef !== 'string') return undefined;
        return nodesBySvgId.get(nodeRef) ?? nodesByEquipmentId.get(nodeRef);
    };

    // Load shedding / curtailment actions carry an explicit
    // voltage_level_id in their detail objects — use it directly
    // so the pin lands on the VL node, not on an unrelated line.
    if (details.load_shedding_details?.length) {
        const vlId = details.load_shedding_details[0].voltage_level_id;
        if (vlId) {
            const node = nodesByEquipmentId.get(vlId);
            if (node && Number.isFinite(node.x)) return { x: node.x, y: node.y };
        }
    }
    if (details.curtailment_details?.length) {
        const vlId = details.curtailment_details[0].voltage_level_id;
        if (vlId) {
            const node = nodesByEquipmentId.get(vlId);
            if (node && Number.isFinite(node.x)) return { x: node.x, y: node.y };
        }
    }
    if (details.redispatch_details?.length) {
        const vlId = details.redispatch_details[0].voltage_level_id;
        if (vlId) {
            const node = nodesByEquipmentId.get(vlId);
            if (node && Number.isFinite(node.x)) return { x: node.x, y: node.y };
        }
    }

    // Try line targets first
    const lineTargets = getActionTargetLines(details, actionId, edgesByEquipmentId);
    for (const lineName of lineTargets) {
        const edge = edgesByEquipmentId.get(lineName);
        if (!edge) continue;
        const n1 = lookupNode(edge.node1);
        const n2 = lookupNode(edge.node2);
        if (n1 && n2 && Number.isFinite(n1.x) && Number.isFinite(n2.x)) {
            return { x: (n1.x + n2.x) / 2, y: (n1.y + n2.y) / 2 };
        }
        if (n1 && Number.isFinite(n1.x)) return { x: n1.x, y: n1.y };
        if (n2 && Number.isFinite(n2.x)) return { x: n2.x, y: n2.y };
    }

    // Fallback on voltage-level targets
    const vlTargets = getActionTargetVoltageLevels(details, actionId, nodesByEquipmentId);
    for (const vlName of vlTargets) {
        const node = nodesByEquipmentId.get(vlName);
        if (node && Number.isFinite(node.x)) {
            return { x: node.x, y: node.y };
        }
    }

    // Last resort: max_rho_line (a line the action redistributes onto)
    if (details.max_rho_line) {
        const edge = edgesByEquipmentId.get(details.max_rho_line);
        if (edge) {
            const n1 = lookupNode(edge.node1);
            const n2 = lookupNode(edge.node2);
            if (n1 && n2 && Number.isFinite(n1.x) && Number.isFinite(n2.x)) {
                return { x: (n1.x + n2.x) / 2, y: (n1.y + n2.y) / 2 };
            }
        }
    }
    return null;
};

/**
 * Build the list of pin descriptors for the action-overview view.
 * Pure function — no DOM access — so it can be unit-tested.
 *
 * When `overviewFilter` is provided, pins whose action does not pass
 * the active category + threshold filters are dropped. The same
 * predicate drives the ActionFeed card filtering, keeping the two
 * views in lock-step.
 *
 * Each pin sits on its anchor, colocated or not: the render layer
 * spreads the overlapping ones at the current pin size
 * (`pinGlyph.js` `spreadPins`).
 */
export const buildActionOverviewPins = (
    actions: Record<string, ActionDetail>,
    metaIndex: MetadataIndex,
    monitoringFactor: number,
    filterIds?: Iterable<string>,
    overviewFilter?: {
        categories: Record<ActionSeverityCategory, boolean>;
        threshold: number;
    } | null,
    titleOf: PinTitleOf = formatPinTitle,
): ActionPinInfo[] => {
    const allowed = filterIds ? new Set(filterIds) : null;
    const pins: ActionPinInfo[] = [];
    for (const [actionId, details] of Object.entries(actions)) {
        if (allowed && !allowed.has(actionId)) continue;
        // Skip combined-action entries (key contains '+') — those are
        // rendered separately by buildCombinedActionPins with a curved
        // connection between their constituent unitary pins.
        if (actionId.includes('+')) continue;
        if (overviewFilter && !actionPassesOverviewFilter(
            details, monitoringFactor, overviewFilter.categories, overviewFilter.threshold,
        )) continue;
        const anchor = resolveActionAnchor(actionId, details, metaIndex);
        if (!anchor) continue;
        const severity = computeActionSeverity(details, monitoringFactor);
        const label = formatPinLabel(details);
        const title = titleOf(actionId, details);
        pins.push({ id: actionId, x: anchor.x, y: anchor.y, severity, label, title });
    }
    return pins;
};

/**
 * Format the SVG-title tooltip shown on hover for an un-simulated pin.
 * When {@link scoreInfo} is provided the tooltip carries the same
 * score-table data the Manual Selection dropdown exposes (type,
 * score, rank in category, MW/tap start), so the operator can triage
 * without leaving the overview. Falls back to a generic prompt when
 * score info is absent (e.g. older session reloads).
 */
export const buildUnsimulatedPinTitle = (
    id: string,
    info: UnsimulatedActionScoreInfo | undefined,
): string => {
    if (!info) {
        return `${id} — not yet simulated (double-click to run)`;
    }
    const lines: string[] = [
        `${id} — not yet simulated (double-click to run)`,
        `Type: ${info.type}`,
        `Score: ${info.score.toFixed(2)} — rank ${info.rankInType} of ${info.countInType} (max ${info.maxScoreInType.toFixed(2)})`,
    ];
    if (info.mwStart != null) {
        lines.push(`MW start: ${info.mwStart.toFixed(1)} MW`);
    }
    if (info.tapStart) {
        const ts = info.tapStart;
        const range = ts.low_tap != null && ts.high_tap != null
            ? ` (range ${ts.low_tap} … ${ts.high_tap})`
            : '';
        lines.push(`Tap start: ${ts.tap}${range}`);
    }
    return lines.join('\n');
};

/**
 * The voltage level the recommender scored an action on (its score
 * params' `substation`), as a pin anchor — for an injection, whose id
 * names a generator / load the metadata index does not know.
 */
export const scoredNodeAnchor = (
    info: UnsimulatedActionScoreInfo | undefined,
    metaIndex: MetadataIndex,
): { x: number; y: number } | null => {
    const node = info?.substation ? metaIndex.nodesByEquipmentId.get(info.substation) : undefined;
    return node && Number.isFinite(node.x) && Number.isFinite(node.y) ? { x: node.x, y: node.y } : null;
};

/**
 * Build pin descriptors for actions that appear in the score table but
 * have NOT yet been simulated. These are rendered as dimmed, dashed
 * pins the operator can double-click to trigger a manual simulation.
 *
 * An unsimulated action has no `ActionDetail`, so anchoring goes
 * through `resolveActionAnchor` with a minimal stub; the helper
 * internally falls back on edge/VL lookups based on the id alone,
 * which matches what the score table does for line / coupling / PST
 * actions. Items that cannot be resolved are silently skipped.
 *
 * Pins whose id is already present in `simulatedIds` are skipped so
 * we never double-pin an action that is both scored and simulated.
 *
 * Pure function — no DOM access.
 */
export const buildUnsimulatedActionPins = (
    scoredActionIds: readonly string[],
    simulatedIds: ReadonlySet<string>,
    metaIndex: MetadataIndex,
    scoreInfo?: Readonly<Record<string, UnsimulatedActionScoreInfo>>,
    titleOf: UnsimulatedPinTitleOf = buildUnsimulatedPinTitle,
): ActionPinInfo[] => {
    const pins: ActionPinInfo[] = [];
    const seen = new Set<string>();
    const stub: ActionDetail = {
        description_unitaire: '',
        rho_before: null,
        rho_after: null,
        max_rho: null,
        max_rho_line: '',
        is_rho_reduction: false,
    };
    for (const rawId of scoredActionIds) {
        const id = rawId.trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (simulatedIds.has(id)) continue;
        const anchor = resolveActionAnchor(id, stub, metaIndex) ?? scoredNodeAnchor(scoreInfo?.[id], metaIndex);
        if (!anchor) continue;
        pins.push({
            id,
            x: anchor.x,
            y: anchor.y,
            severity: 'grey',
            label: '?',
            title: titleOf(id, scoreInfo?.[id]),
            unsimulated: true,
        });
    }
    return pins;
};

/**
 * The pins of the actions simulated together: the `+` keys of `actions`
 * (`combined_actions` holds what is only estimated). One whose actions do not
 * all have a pin of their own has none either.
 *
 * Pure function — no DOM access.
 */
export const buildCombinedActionPins = (
    actions: Record<string, ActionDetail> | null | undefined,
    unitaryPins: readonly ActionPinInfo[],
    monitoringFactor: number,
    titleOf?: PinTitleOf,
): CombinedPinInfo[] => {
    if (!actions) return [];
    const pinById = new Map(unitaryPins.map(p => [p.id, p]));
    const result: CombinedPinInfo[] = [];
    for (const [id, detail] of Object.entries(actions)) {
        const actionIds = id.split('+');
        const ends = actionIds.flatMap(actionId => pinById.get(actionId) ?? []);
        if (actionIds.length < 2 || ends.length < actionIds.length) continue;
        result.push({
            id,
            actionIds,
            ...combinedPinLinks(ends),
            label: formatPinLabel(detail),
            title: titleOf ? titleOf(id, detail) : formatPinTitle(actionIds.join(' + '), detail),
            severity: computeActionSeverity(detail, monitoringFactor),
        });
    }
    return result;
};

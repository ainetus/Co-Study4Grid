// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type { EdgeMeta, NodeMeta } from '../types';
import type { PendingSuggestion } from '../utils/suggestionMerge';
import { ACTION_TYPE_LABELS, classifyActionTypes } from '../utils/actionTypes';
import { humanizeIds, pendingTitle } from '../utils/actionLabels';
import { colors, radius, text } from '../styles/tokens';
import { ActionTypeIcon } from './ActionTypeIcon';

interface PendingSuggestionsProps {
    /** The suggestions that have no card yet, in the order they are simulated. */
    suggestions: [string, PendingSuggestion][];
    /** How many the list has room for (progressive reveal); the others are counted. */
    room: number;
    displayName: (id: string) => string;
    nodesByEquipmentId: Map<string, NodeMeta> | null;
    edgesByEquipmentId: Map<string, EdgeMeta> | null;
}

/**
 * The suggestions of the analysis under way that are found and not simulated
 * yet: each on a line, under the title its card will have. The card takes over
 * once the action is assessed.
 */
export default function PendingSuggestions({
    suggestions, room, displayName, nodesByEquipmentId, edgesByEquipmentId,
}: PendingSuggestionsProps) {
    const named = suggestions.map(([id, found]) => {
        const kind = [...classifyActionTypes(id, found.description_unitaire, null)][0];
        const { text: title, hidden } = pendingTitle(id, found, displayName, nodesByEquipmentId, edgesByEquipmentId);
        return { id, found, kind, hidden, title: title || (kind ? ACTION_TYPE_LABELS[kind] : id) };
    });
    const others = named.slice(room);
    return (
        <ul
            data-testid="pending-suggestions"
            aria-label="Suggestions being simulated"
            style={{ listStyle: 'none', margin: '0 0 10px 0', padding: 0 }}
        >
            {named.slice(0, room).map(({ id, found, kind, hidden, title }) => {
                const known = found.description_unitaire && found.description_unitaire !== 'No description available'
                    ? [humanizeIds(found.description_unitaire, displayName)] : [];
                return (
                    <li
                        key={id}
                        data-testid={`pending-suggestion-${id}`}
                        title={[...known, ...(hidden.length > 0 ? [`+ ${hidden.join(', ')}`] : []), id].join('\n')}
                        style={{
                            display: 'flex', alignItems: 'baseline', gap: '6px', padding: '4px 8px', marginBottom: '4px',
                            border: `1px dashed ${colors.border}`, borderRadius: radius.lg,
                            background: colors.surface, color: colors.textSecondary, fontSize: text.sm, lineHeight: 1.4,
                        }}
                    >
                        {kind && (
                            <span
                                title={ACTION_TYPE_LABELS[kind]}
                                aria-label={ACTION_TYPE_LABELS[kind]}
                                role="img"
                                style={{ display: 'inline-flex', flexShrink: 0, alignSelf: 'center' }}
                            >
                                <ActionTypeIcon kind={kind} />
                            </span>
                        )}
                        <span style={{ flex: 1, minWidth: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{title}</span>
                        <span className="suggestion-pending" style={{ flexShrink: 0, fontSize: text.xs, fontStyle: 'italic', color: colors.textTertiary }}>
                            simulating…
                        </span>
                    </li>
                );
            })}
            {others.length > 0 && (
                <li
                    data-testid="pending-suggestions-others"
                    title={others.map(o => o.title).join('\n')}
                    style={{ fontSize: text.xs, color: colors.textTertiary, fontStyle: 'italic', cursor: 'help' }}
                >
                    and {others.length} more
                </li>
            )}
        </ul>
    );
}

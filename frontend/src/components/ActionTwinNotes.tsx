// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/*
 * The action feed's two notices about the operator's actions a model
 * suggested too (`utils/actionTwins`): over the Selected list, the
 * hint naming them; under "Suggestions produced by …", the suggestions
 * left out because they repeat one of them.
 */

import React from 'react';
import type { ActionDetail } from '../types';
import { actionTitle } from '../utils/actionLabels';
import { repeatsByAction, type ActionTwins } from '../utils/actionTwins';
import { colors } from '../styles/tokens';

const titleOf = (id: string, details: ActionDetail | undefined, displayName: (id: string) => string): string =>
    actionTitle(id, displayName, { details })?.text ?? id;

interface SelectedOverlapHintProps {
    /** The Selected list's entries, in feed order. */
    entries: [string, ActionDetail][];
    twins: ActionTwins | undefined;
    displayName: (id: string) => string;
    onDismiss: () => void;
}

/** "Also recommended by the recent analysis: <names>" — the selected operator actions a model suggested too. */
export const SelectedOverlapHint: React.FC<SelectedOverlapHintProps> = ({ entries, twins, displayName, onDismiss }) => {
    const overlap = entries.filter(([id]) => twins?.alsoSuggestedBy.has(id));
    if (overlap.length === 0) return null;
    return (
        <div
            data-testid="selected-overlap-hint"
            style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
                gap: '6px', marginBottom: '8px',
                fontSize: '11px', color: colors.textTertiary, fontStyle: 'italic',
            }}
        >
            <div title={overlap.map(([id]) => id).join(', ')}>
                Also recommended by the recent analysis: {overlap.map(([id, details]) => titleOf(id, details, displayName)).join(', ')}
            </div>
            <button onClick={onDismiss} style={{ flexShrink: 0, background: 'none', border: 'none', cursor: 'pointer', padding: '0', fontSize: '14px', lineHeight: 1, color: colors.textTertiary }} title="Dismiss">&times;</button>
        </div>
    );
};

interface RepeatedSuggestionsNoteProps {
    twins: ActionTwins | undefined;
    /** The feed's actions — the operator's cards the left-out suggestions repeat. */
    actions: Record<string, ActionDetail>;
    displayName: (id: string) => string;
    modelLabel: string;
}

/** "N suggestion(s) already simulated by you, not repeated: <names>" — named by the operator's cards. */
export const RepeatedSuggestionsNote: React.FC<RepeatedSuggestionsNoteProps> = ({ twins, actions, displayName, modelLabel }) => {
    const n = twins?.repeats.size ?? 0;
    if (!twins || n === 0) return null;
    const groups = repeatsByAction(twins);
    return (
        <div
            data-testid="repeated-suggestions-note"
            title={`${modelLabel} also suggested these actions, which you had already simulated: their cards, tagged "also suggested", stand for both.\n${
                groups.map(g => `${g.suggestionIds.join(', ')} = ${g.userId}`).join('\n')}`}
        >
            {n === 1 ? '1 suggestion' : `${n} suggestions`} already simulated by you, not repeated:{' '}
            {groups.map((g, i) => (
                <React.Fragment key={g.userId}>
                    {i > 0 && ', '}
                    <strong style={{ fontStyle: 'normal', color: colors.textSecondary }}>{titleOf(g.userId, actions[g.userId], displayName)}</strong>
                </React.Fragment>
            ))}
        </div>
    );
};

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import React from 'react';
import { actionTitle, type ActionTitleSources } from '../utils/actionLabels';
import CopyIdButton from './CopyIdButton';

interface ActionNameProps extends ActionTitleSources {
    id: string;
    displayName: (id: string) => string;
    testId?: string;
    /** Offer the copy button (off where another control sits beside the
     *  name — a selection chip's ✕). */
    copy?: boolean;
}

/**
 * An action as the tables that list actions read it (Manual Selection,
 * Combine Actions): the title its card gives it — ``Coupling - MANDARINS
 * 400kV`` — with the raw id on hover and one click away (copy). An action
 * that names nothing (a catalogue UUID) reads by its id.
 */
const ActionName: React.FC<ActionNameProps> = ({ id, displayName, testId, copy = true, ...sources }) => {
    const title = actionTitle(id, displayName, sources);
    if (!title) return <span data-testid={testId} title={id}>{id}</span>;
    const tooltip = title.hidden.length > 0 ? `${id}\n+ ${title.hidden.join(', ')}` : id;
    return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', minWidth: 0 }}>
            <span data-testid={testId} data-action-id={id} title={tooltip} style={{ overflowWrap: 'anywhere' }}>
                {title.text}
            </span>
            {copy && <CopyIdButton value={id} label="action id" />}
        </span>
    );
};

export default ActionName;

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import React from 'react';
import { colors, text } from '../styles/tokens';

const TONES = {
    warning: { line: colors.warningStrong, button: colors.warning, buttonText: colors.textOnBright },
    info: { line: colors.info, button: colors.infoBorder, buttonText: colors.infoText },
    accent: { line: colors.accent, button: colors.accentBorder, buttonText: colors.accentText },
};

interface SetpointEditorProps {
    tone: keyof typeof TONES;
    label: React.ReactNode;
    /** What the action is at. */
    value: string;
    /** What the operator typed over it. */
    typed: string | undefined;
    min?: number;
    max?: number;
    step: number;
    width?: string;
    /** False on the card of a combination of which several actions set one: the value is only told. */
    editable: boolean;
    resimulating: boolean;
    onType: (value: string) => void;
    onResimulate: () => void;
    fieldTestId: string;
    buttonTestId: string;
    /** Told beside the field: its bounds. */
    children?: React.ReactNode;
}

/** The MW, or the tap, an action sets, and Re-simulate with another one. */
const SetpointEditor: React.FC<SetpointEditorProps> = ({
    tone, label, value, typed, min, max, step, width = '65px', editable, resimulating,
    onType, onResimulate, fieldTestId, buttonTestId, children,
}) => {
    const { line, button, buttonText } = TONES[tone];
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <span>{label}</span>
            {editable ? (
                <input
                    data-testid={fieldTestId}
                    type="number"
                    min={min}
                    max={max}
                    step={step}
                    value={typed ?? value}
                    onChange={(e) => onType(e.target.value)}
                    style={{ width, fontSize: text.xs, fontFamily: 'monospace', padding: '2px 4px', border: `1px solid ${line}`, borderRadius: '3px', textAlign: 'right' }}
                />
            ) : <strong style={{ fontFamily: 'monospace' }}>{value}</strong>}
            {children}
            {editable ? (
                <button
                    data-testid={buttonTestId}
                    onClick={onResimulate}
                    disabled={resimulating}
                    style={{ fontSize: '10px', padding: '2px 8px', borderRadius: '3px', border: `1px solid ${line}`, background: button, color: buttonText, cursor: resimulating ? 'wait' : 'pointer', fontWeight: 600, whiteSpace: 'nowrap' }}
                >
                    {resimulating ? 'Simulating...' : 'Re-simulate'}
                </button>
            ) : <span style={{ fontSize: '10px', fontWeight: 400 }}>set on each action's own card</span>}
        </div>
    );
};

export default SetpointEditor;

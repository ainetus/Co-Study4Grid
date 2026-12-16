// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type React from 'react';
import { colors } from '../styles/tokens';

const buttonStyle: React.CSSProperties = {
    background: colors.surface, color: colors.textPrimary, border: `1px solid ${colors.border}`, borderRadius: 4,
    padding: '5px 12px', cursor: 'pointer', fontSize: 14, fontWeight: 600, boxShadow: '0 2px 5px rgba(0,0,0,0.15)',
};

/** A button of a map's bottom-left control cluster: the zoom row, and the Tie button of a detached tab. */
export function MapControlButton({ style, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
    return <button type="button" {...props} style={{ ...buttonStyle, ...style }} />;
}

interface ZoomControlsProps {
    onZoomIn: () => void;
    onZoomOut: () => void;
    onReset: () => void;
    /** The Unzoom button's tooltip: what it returns to. */
    resetTitle?: string;
}

/**
 * The zoom row every map shares — `+`, `🔍 Unzoom`, `-` — at the bottom
 * left of the network diagrams, the Overflow Geo view and the Context
 * tab, the legend facing it at the bottom right.
 */
export default function ZoomControls({ onZoomIn, onZoomOut, onReset, resetTitle = 'Reset view' }: ZoomControlsProps) {
    return (
        // Its cluster may let the pointer through to the map; the buttons take it.
        <div data-testid="zoom-controls" style={{ display: 'flex', gap: 4, alignItems: 'center', pointerEvents: 'auto' }}>
            <MapControlButton onClick={onZoomIn} title="Zoom In">+</MapControlButton>
            <MapControlButton onClick={onReset} title={resetTitle} style={{ padding: '5px 14px', fontSize: 12 }}>
                {'🔍 Unzoom'}
            </MapControlButton>
            <MapControlButton onClick={onZoomOut} title="Zoom Out">-</MapControlButton>
        </div>
    );
}

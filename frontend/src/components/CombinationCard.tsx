// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import React from 'react';
import type { CombinationEstimate } from '../hooks/useCombinationEstimate';
import { colors } from '../styles/tokens';
import { idTooltip } from '../utils/actionLabels';
import type { SimulationFeedback } from '../utils/combinations';

interface CombinationCardProps extends CombinationEstimate {
    /** How many actions are selected together. */
    count: number;
    /** Their simulation, once asked for. */
    simulation: SimulationFeedback | null;
    simulating: boolean;
    /** A simulation runs, of these actions or of another: one at a time. */
    busy: boolean;
    monitoringFactor: number;
    onSimulate: () => void;
    displayName: (id: string) => string;
}

const headingStyle: React.CSSProperties = {
    fontSize: '11px', fontWeight: 700, color: colors.textTertiary, textTransform: 'uppercase',
    marginBottom: '8px', letterSpacing: '0.5px',
};
const alertStyle: React.CSSProperties = {
    fontSize: '11px', color: colors.danger, marginTop: '6px', fontWeight: 600, background: colors.dangerSoft,
    padding: '2px 8px', borderRadius: '4px', display: 'inline-block',
};

/**
 * The selected actions together: on the left their estimate, there without a
 * gesture; on the right their simulation, the one gesture left to the operator.
 * It keeps its place and height from one selection to the next, so that the
 * table above does not move under the pointer.
 */
const CombinationCard: React.FC<CombinationCardProps> = ({
    count,
    estimate,
    refusal,
    estimating,
    simulation,
    simulating,
    busy,
    monitoringFactor,
    onSimulate,
    displayName,
}) => {
    const loadingColor = (rho: number) => (rho <= monitoringFactor ? colors.success : colors.warningStrong);
    const maxLoading = (label: string, rho: number | null | undefined, line: string | undefined) => (
        <>
            <div style={{ fontSize: '13px', marginBottom: '4px' }}>
                {label}: <strong style={{ color: loadingColor(rho ?? Infinity), fontSize: '16px' }}>{rho != null ? `${(rho * 100).toFixed(1)}%` : 'N/A'}</strong>
            </div>
            <div style={{ fontSize: '12px', color: colors.textTertiary }} title={idTooltip(line, displayName)}>
                Line: {line ? displayName(line) : 'N/A'}
            </div>
        </>
    );
    // The overload being solved, when another line is the most loaded.
    const target = estimate?.target_max_rho != null && estimate.target_max_rho_line && estimate.target_max_rho_line !== 'N/A'
        && estimate.target_max_rho_line !== estimate.max_rho_line
        ? { rho: estimate.target_max_rho, line: estimate.target_max_rho_line }
        : null;

    return (
        <div data-testid="comparison-card" style={{
            display: 'flex', flexShrink: 0, gap: '30px', minHeight: '101px', padding: '12px 15px', borderRadius: '8px',
            background: count > 1 ? colors.infoSoft : colors.surfaceMuted,
            borderLeft: `5px solid ${count > 1 ? colors.info : colors.border}`,
        }}>
            {count < 2 ? (
                <div data-testid="combination-hint" style={{ margin: 'auto', color: colors.textTertiary, fontSize: '13px' }}>
                    Select two actions or more: their combined effect is estimated as you select them.
                </div>
            ) : (
                <>
                    <div aria-live="polite" style={{ flex: 1, borderRight: `1px solid ${colors.border}`, paddingRight: '15px' }}>
                        <div style={headingStyle}>Estimated Effect ({count} actions)</div>
                        {estimating && (
                            <div data-testid="combination-estimating" style={{ color: colors.textTertiary, fontSize: '13px', fontStyle: 'italic' }}>Estimating…</div>
                        )}
                        {estimate && maxLoading('Estimated Max Loading', estimate.max_rho, estimate.max_rho_line)}
                        {target && (
                            <div data-testid="target-max-rho" title={idTooltip(target.line, displayName)}
                                style={{ fontSize: '11px', color: colors.textSecondary, marginTop: '6px', padding: '4px 8px', background: colors.surface, borderRadius: '4px', display: 'inline-block' }}>
                                Target overload: <strong style={{ color: loadingColor(target.rho) }}>{(target.rho * 100).toFixed(1)}%</strong> on {displayName(target.line)}
                            </div>
                        )}
                        {refusal && (
                            <div data-testid="estimate-refusal" style={{ fontSize: '12px', color: colors.warningText }}>Not estimated. {refusal}</div>
                        )}
                    </div>
                    <div style={{ flex: 1 }}>
                        <div style={headingStyle}>Simulation Result</div>
                        {simulating && (
                            <div style={{ color: colors.brandStrong, fontSize: '13px' }}>⌛ Simulating combined action...</div>
                        )}
                        {!simulating && simulation && (
                            <div data-testid="simulation-feedback">
                                {!simulation.non_convergence && maxLoading('Actual Max Loading', simulation.max_rho, simulation.max_rho_line)}
                                {simulation.is_islanded && (
                                    <div style={alertStyle}>Islanding detected ({simulation.disconnected_mw?.toFixed(1)} MW disconnected)</div>
                                )}
                                {simulation.non_convergence && (
                                    <div style={alertStyle}>Non-convergence: {simulation.non_convergence}</div>
                                )}
                            </div>
                        )}
                        {!simulating && !simulation && (
                            <button
                                onClick={onSimulate}
                                disabled={busy}
                                data-testid="simulate-combined-button"
                                style={{
                                    padding: '8px 18px', border: 'none', borderRadius: '6px', fontWeight: 'bold', fontSize: '13px',
                                    background: busy ? colors.disabled : colors.success, color: colors.textOnBrand,
                                    cursor: busy ? 'not-allowed' : 'pointer',
                                }}
                            >
                                Simulate Combined
                            </button>
                        )}
                    </div>
                </>
            )}
        </div>
    );
};

export default CombinationCard;

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import React from 'react';
import type { ActionDetail } from '../types';
import { colors } from '../styles/tokens';
import ActionName from './ActionName';
import { idTooltip } from '../utils/actionLabels';
import type { SimulationFeedback } from '../utils/combinations';

/** A combination estimated with the analysis, or simulated since — of two actions or more. */
export interface ComputedPairEntry {
    id: string;
    /** The actions, in the order of `betas`. */
    actionIds: string[];
    betas?: number[];
    estimated_max_rho?: number | null;
    estimated_max_rho_line?: string;
    target_max_rho?: number | null;
    target_max_rho_line?: string;
    /** Why there is no estimate, in the operator's words. */
    refusal?: string;
    /** An action was simulated again since: the estimate is being asked again. */
    outdated?: boolean;
    /** Its simulation, once made. */
    simulation: SimulationFeedback | null;
}

interface ComputedPairsTableProps {
    computedPairsList: ComputedPairEntry[];
    monitoringFactor: number;
    simulating: boolean;
    onSimulate: (actionId: string) => void;
    /** Names the actions (their card title) and the lines; ids on hover. */
    displayName?: (id: string) => string;
    /** The details of the actions simulated so far — a combination's read
     *  by what they act on. */
    actionDetails?: Record<string, ActionDetail>;
    /** The analysis' score table: the score type of an unsimulated part. */
    actionScores?: Record<string, object> | null;
}

/** A line per action, its coefficient at the end: they stay together when the name takes two. */
const ACTION_LINE: React.CSSProperties = { display: 'flex', alignItems: 'baseline', gap: '6px', lineHeight: '18px' };
const LINE_END: React.CSSProperties = { marginLeft: 'auto', flexShrink: 0, whiteSpace: 'nowrap' };
/** On one line, a sentence would take the width of the names, above all in a narrow window. */
const SENTENCE: React.CSSProperties = { width: '120px', minWidth: '100%' };

const ComputedPairsTable: React.FC<ComputedPairsTableProps> = ({
    computedPairsList,
    monitoringFactor,
    simulating,
    onSimulate,
    displayName = (id: string) => id,
    actionDetails,
    actionScores,
}) => {
    return (
        // The window's whole height under the tabs (it scrolls the rest), a
        // few rows kept in sight when the window is short.
        <div data-testid="computed-pairs-scroll" style={{ flex: 1, minHeight: 160, overflowY: 'auto' }}>
            <table className="action-table">
                <thead style={{ position: 'sticky', top: 0, zIndex: 1 }}>
                    <tr>
                        <th>
                            <div style={ACTION_LINE}><span>Actions</span>{' '}<span style={LINE_END}>Betas</span></div>
                        </th>
                        <th>Max Loading (Est.)</th>
                        <th>Line (Est.)</th>
                        <th>Simulated Max Rho</th>
                        <th>Simulated Line</th>
                        <th>Action</th>
                    </tr>
                </thead>
                <tbody>
                    {computedPairsList.length === 0 ? (
                        <tr>
                            <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: colors.textTertiary, fontStyle: 'italic' }}>
                                No computed combinations found.<br />Go to <strong>Explore Combinations</strong> to create new ones.
                            </td>
                        </tr>
                    ) : computedPairsList.map(p => {
                        const estMaxRho = p.estimated_max_rho;
                        // A load flow that diverges gives a loading of 0.
                        const simMaxRho = p.simulation?.non_convergence ? null : p.simulation?.max_rho;

                        return (
                            <tr key={p.id}>
                                <td style={{ fontWeight: 'bold', fontSize: '12px' }}>
                                    {p.actionIds.map((part, i) => (
                                        <div key={part} style={ACTION_LINE}>
                                            <ActionName id={part} displayName={displayName} details={actionDetails?.[part]}
                                                actionScores={actionScores} testId={`pair-${p.id}-action${i + 1}`} />
                                            {i < p.actionIds.length - 1 && <span style={{ color: colors.textTertiary }}>+</span>}
                                            {' '}
                                            <span data-testid={`pair-${p.id}-beta${i + 1}`} style={{ ...LINE_END, fontSize: '11px', fontWeight: 'normal', fontFamily: 'monospace', color: colors.textTertiary }}>
                                                {p.betas?.[i]?.toFixed(2) ?? '-'}
                                            </span>
                                        </div>
                                    ))}
                                </td>
                                <td title={p.outdated ? 'Being estimated again: one of the actions was simulated again' : undefined}
                                    style={{ opacity: p.outdated ? 0.5 : undefined }}>
                                    {estMaxRho != null && !isNaN(estMaxRho) ? (
                                        <span className="metric-badge metric-rho" style={{
                                            background: estMaxRho > monitoringFactor ? colors.dangerSoft : estMaxRho > (monitoringFactor - 0.05) ? colors.warningSoft : colors.successSoft,
                                            color: estMaxRho > monitoringFactor ? colors.dangerText : estMaxRho > (monitoringFactor - 0.05) ? colors.warningText : colors.successStrong,
                                            border: estMaxRho > monitoringFactor ? `1px solid ${colors.dangerText}` : estMaxRho > (monitoringFactor - 0.05) ? `1px solid ${colors.warningText}` : `1px dashed ${colors.successStrong}`
                                        }}>
                                            {(estMaxRho * 100).toFixed(1)}%
                                        </span>
                                    ) : '—'}
                                </td>
                                <td style={{ fontSize: '11px', color: colors.textTertiary, fontStyle: 'italic' }} title={idTooltip(p.estimated_max_rho_line, displayName)}>
                                    {p.refusal
                                        ? <div style={SENTENCE}>{p.refusal}</div>
                                        : p.estimated_max_rho_line ? displayName(p.estimated_max_rho_line) : 'N/A'}
                                    {p.target_max_rho != null && p.target_max_rho_line && p.target_max_rho_line !== 'N/A' && p.target_max_rho_line !== p.estimated_max_rho_line && (
                                        <div style={{ fontSize: '10px', color: colors.textTertiary, marginTop: '2px', fontStyle: 'normal' }} title={`Max on the overloads to solve${idTooltip(p.target_max_rho_line, displayName) ? ` (${p.target_max_rho_line})` : ''}`}>
                                            target: {(p.target_max_rho * 100).toFixed(1)}% on {displayName(p.target_max_rho_line)}
                                        </div>
                                    )}
                                </td>

                                <td style={{ textAlign: 'center' }}>
                                    {simMaxRho != null ? (
                                        <span className="metric-badge metric-rho" style={{
                                            background: simMaxRho > monitoringFactor ? colors.dangerSoft : simMaxRho > (monitoringFactor - 0.05) ? colors.warningSoft : colors.successSoft,
                                            color: simMaxRho > monitoringFactor ? colors.dangerText : simMaxRho > (monitoringFactor - 0.05) ? colors.warningText : colors.successStrong
                                        }}>
                                            {(simMaxRho * 100).toFixed(1)}%
                                            {p.simulation?.is_islanded && (
                                                <span style={{ fontSize: '10px', marginLeft: '4px' }} title="Islanding detected">🏝️</span>
                                            )}
                                        </span>
                                    ) : p.simulation?.non_convergence ? (
                                        <span title={p.simulation.non_convergence} style={{ color: colors.danger, fontSize: '11px', fontWeight: 600, cursor: 'help' }}>divergent</span>
                                    ) : (
                                        <span style={{ color: colors.textTertiary, fontSize: '11px' }}>Not simulated</span>
                                    )}
                                </td>
                                <td style={{ fontSize: '11px', color: colors.textPrimary, fontWeight: p.simulation ? 'bold' : 'normal' }}
                                    title={idTooltip(p.simulation?.max_rho_line, displayName)}>
                                    {p.simulation?.max_rho_line ? displayName(p.simulation.max_rho_line) : '-'}
                                </td>

                                <td>
                                    <button
                                        onClick={() => onSimulate(p.id)}
                                        disabled={simulating}
                                        style={{
                                            padding: '6px 14px',
                                            background: p.simulation ? colors.brand : colors.success,
                                            color: colors.textOnBrand,
                                            border: 'none',
                                            borderRadius: '4px',
                                            cursor: simulating ? 'not-allowed' : 'pointer',
                                            fontSize: '11px',
                                            fontWeight: 'bold',
                                            opacity: simulating ? 0.6 : 1,
                                            minWidth: '100px'
                                        }}
                                    >
                                        {simulating ? '⌛' : (p.simulation ? 'Re-Simulate' : 'Simulate')}
                                    </button>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
};

export default ComputedPairsTable;

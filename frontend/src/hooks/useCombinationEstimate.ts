// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// What the actions selected in the Combine Actions window do together,
// estimated by superposition (POST /api/compute-superposition) as they are
// selected: there is nothing to ask for. The pairs of the analysis come
// estimated with it, and are read at once.

import { useEffect, useEffectEvent, useState } from 'react';
import { api } from '../api';
import type { ActionDetail, AnalysisResult, CombinedAction } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { combinedId, numberOf, simulatedAs, topologiesOf } from '../utils/combinations';
import { interactionLogger } from '../utils/interactionLogger';

/** Actions picked one after the other are asked about once, when the selection rests. */
export const SELECTION_REST_MS = 250;

export interface CombinationEstimateArgs {
    /** The actions to estimate together, sorted, each once. */
    parts: readonly string[];
    contingency: string[];
    analysisResult: AnalysisResult | null;
    /** The actions as simulated so far. */
    details: Record<string, ActionDetail>;
}

export interface CombinationEstimate {
    estimate: CombinedAction | null;
    /** Why there is none: the actions do not lend themselves to it, or the request failed. */
    refusal: string | null;
    estimating: boolean;
}

export function useCombinationEstimate(
    { parts, contingency, analysisResult, details }: CombinationEstimateArgs,
): CombinationEstimate {
    // All an estimate depends on. Another analysis may solve other overloads.
    const question = parts.length > 1 && contingency.length > 0
        ? `${contingency.join('+')} | ${numberOf(analysisResult?.action_scores)} | ${simulatedAs(parts, details)}`
        : null;
    // Each answer is kept under its question: back to a selection, its estimate is there.
    const [answers, setAnswers] = useState<Record<string, CombinedAction>>({});
    const [failure, setFailure] = useState<{ question: string; message: string } | null>(null);

    const answer = question === null
        ? undefined
        : analysisResult?.combined_actions?.[combinedId(parts)] ?? answers[question];
    const estimate = answer && !answer.outdated && !answer.error ? answer : null;
    const unanswered = answer ? null : question;
    const failed = unanswered !== null && failure?.question === unanswered ? failure.message : null;
    const refusal = answer && !answer.outdated ? answer.error ?? null : failed;

    const ask = useEffectEvent(() => api.computeSuperposition(parts, contingency, topologiesOf(parts, details, analysisResult?.action_scores)));
    useEffect(() => {
        if (unanswered === null) return;
        let selected = true;
        const timer = setTimeout(() => {
            setFailure(null);
            ask().then(
                answered => setAnswers(prev => ({ ...prev, [unanswered]: answered })),
                (e: unknown) => { if (selected) setFailure({ question: unanswered, message: apiErrorMessage(e) }); },
            );
        }, SELECTION_REST_MS);
        return () => {
            selected = false;
            clearTimeout(timer);
        };
    }, [unanswered]);

    useEffect(() => {
        if (!estimate) return;
        interactionLogger.record('combine_pair_estimated', {
            action_ids: estimate.action_ids,
            estimated_max_rho: estimate.max_rho,
            estimated_max_rho_line: estimate.max_rho_line,
        });
    }, [estimate]);

    return { estimate, refusal, estimating: question !== null && !estimate && !refusal };
}

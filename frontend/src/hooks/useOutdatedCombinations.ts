// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// The combinations an analysis estimated, kept true to their actions: one
// simulated again with another MW or tap (`useActions`), or that the operator
// already had at another one (`suggestionMerge`), outdates those it is part of
// (`outdatedBy`). Each is asked again here, one after the other: the backend
// answers them one at a time anyway, and the diagram of the action goes in
// between.

import { useEffect, useEffectEvent, useMemo, type Dispatch, type SetStateAction } from 'react';
import { api } from '../api';
import type { AnalysisResult } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { combinedParts, notEstimated, topologiesOf } from '../utils/combinations';

export function useOutdatedCombinations(
    result: AnalysisResult | null,
    setResult: Dispatch<SetStateAction<AnalysisResult | null>>,
    contingency: string[],
): void {
    const combined = result?.combined_actions;
    const [id, outdated] = useMemo(
        () => Object.entries(combined ?? {}).find(([, estimate]) => estimate.outdated) ?? [],
        [combined],
    );

    const ask = useEffectEvent((parts: string[]) => (
        api.computeSuperposition(parts, contingency, topologiesOf(parts, result?.actions, result?.action_scores))));
    useEffect(() => {
        if (!id || contingency.length === 0) return;
        const parts = combinedParts(id);
        ask(parts)
            .catch((e: unknown) => notEstimated(parts, apiErrorMessage(e)))
            .then(estimate => setResult(prev => {
                // Outdated once more, or of another analysis: this answer is not for it.
                if (!prev || prev.combined_actions?.[id] !== outdated) return prev;
                return { ...prev, combined_actions: { ...prev.combined_actions, [id]: estimate } };
            }));
    }, [id, outdated, contingency, setResult]);
}

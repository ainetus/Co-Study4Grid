// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type { SldFeederNode } from '../../types';

/**
 * The entries of pypowsybl's SLD metadata that name an equipment: 'nodes'
 * (lines, transformers, breakers, busbar sections…) and 'feederInfos'
 * (ARROW_ACTIVE / ARROW_REACTIVE, the P / Q arrows); older versions use
 * 'feederNodes'. Unparsable or absent metadata gives none.
 */
export const parseSldMetadata = (sldMetadata: string | null | undefined): SldFeederNode[] => {
    if (!sldMetadata) return [];
    try {
        const meta = JSON.parse(sldMetadata) as {
            nodes?: SldFeederNode[]; feederInfos?: SldFeederNode[]; feederNodes?: SldFeederNode[];
        };
        return [...(meta.nodes ?? []), ...(meta.feederInfos ?? []), ...(meta.feederNodes ?? [])]
            .filter(e => e.equipmentId && e.id);
    } catch {
        return [];
    }
};

/**
 * A record entry by equipment id, trying dot ↔ underscore variants:
 * pypowsybl may sanitize dots differently in the network tables (the keys
 * here) and in the SLD metadata. A `null` key (no equipment) finds nothing.
 */
export const lookupEquipment = <T,>(rec: Record<string, T> | null | undefined, key: string | null): T | undefined => {
    if (!rec || key === null) return undefined;
    if (rec[key] !== undefined) return rec[key];
    const dotted = key.replace(/_/g, '.');
    if (dotted !== key && rec[dotted] !== undefined) return rec[dotted];
    const underscored = key.replace(/\./g, '_');
    if (underscored !== key && rec[underscored] !== undefined) return rec[underscored];
    return undefined;
};

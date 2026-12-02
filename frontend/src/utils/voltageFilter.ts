// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/**
 * The kV filter's rule, in one place: `useDiagrams` hides the NAD elements
 * with it, `BranchLabelLayer` leaves the same branches without value labels
 * and hover.
 */

/** Whether a voltage level is inside the kV range. */
export type VlInRange = (vlId: string) => boolean;

/**
 * The filter's voltage-level test; null while it hides nothing (nominal
 * voltages not known yet, or a range covering every voltage of the grid).
 * A voltage level without a known nominal voltage is out of range.
 */
export const vlInRangeTest = (
    range: readonly [number, number],
    uniqueVoltages: readonly number[],
    nominalVoltageMap: Readonly<Record<string, number>>,
): VlInRange | null => {
    if (uniqueVoltages.length === 0 || Object.keys(nominalVoltageMap).length === 0) return null;
    const [minKv, maxKv] = range;
    if (minKv <= uniqueVoltages[0] && maxKv >= uniqueVoltages[uniqueVoltages.length - 1]) return null;
    return vlId => {
        const kv = nominalVoltageMap[vlId];
        return kv != null && kv >= minKv && kv <= maxKv;
    };
};

/** A branch stays when either of its ends does (a transformer between two voltages is kept by both); an end unknown to the diagram counts as in range. */
export const branchInRange = (test: VlInRange, vl1: string | undefined, vl2: string | undefined): boolean =>
    (vl1 === undefined || test(vl1)) || (vl2 === undefined || test(vl2));

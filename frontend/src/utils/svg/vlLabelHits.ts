// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

/**
 * Where VlLabelLayer's names are, for the click layer (vlInteractions.ts).
 *
 * The names are drawn over the diagram by a layer that takes no pointer
 * events (a press on one must still pan, a wheel on one still zoom), so they
 * are not hit-test targets: the layer registers, per diagram container, a
 * function answering "which voltage level's name is at this point?" and the
 * click layer asks it first — what is drawn on top is what is clicked.
 */

/** The voltage level whose name is drawn at a client point, if any. */
export type VlLabelHit = (clientX: number, clientY: number) => string | null;

const hits = new WeakMap<Element, VlLabelHit>();

/** Register (or, with null, forget) a container's names. */
export const setVlLabelHit = (container: Element, hit: VlLabelHit | null): void => {
    if (hit) hits.set(container, hit);
    else hits.delete(container);
};

/** The voltage level whose name is drawn at a client point of this container, if any. */
export const vlLabelAt = (container: Element, clientX: number, clientY: number): string | null =>
    hits.get(container)?.(clientX, clientY) ?? null;

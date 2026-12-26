// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import PendingSuggestions from './PendingSuggestions';
import type { PendingSuggestion } from '../utils/suggestionMerge';

const names: Record<string, string> = { 'way_1-225': 'MANDAL71WARAN', 'way_2-225': 'BATHIL61G.COE' };
const maps = { displayName: (id: string) => names[id] ?? id, nodesByEquipmentId: null, edgesByEquipmentId: null };
const opening = (line: string): [string, PendingSuggestion] => [`disco_${line}`, {
    description_unitaire: `Ouverture de la ligne '${line}'`,
    action_topology: { lines_or_bus: { [line]: -1 }, lines_ex_bus: { [line]: -1 }, gens_bus: {}, loads_bus: {} },
}];

describe('PendingSuggestions', () => {
    it('names each suggestion as its card will, with its type; its description and id on hover', () => {
        render(<PendingSuggestions {...maps} room={Infinity} suggestions={[opening('way_1-225'), opening('way_2-225')]} />);
        expect(screen.getAllByRole('listitem')).toHaveLength(2);
        const row = screen.getByTestId('pending-suggestion-disco_way_1-225');
        expect(row).toHaveTextContent('Branch - MANDAL71WARANsimulating…');
        expect(row).toHaveAttribute('title', "Ouverture de la ligne 'MANDAL71WARAN'\ndisco_way_1-225");
        expect(within(row).getByRole('img', { name: 'Line disconnection' })).toBeInTheDocument();
        expect(screen.queryByTestId('pending-suggestions-others')).toBeNull();
    });

    it('counts those the list has no room for, and names them on hover', () => {
        render(<PendingSuggestions {...maps} room={1} suggestions={[opening('way_1-225'), opening('way_2-225')]} />);
        expect(screen.getAllByTestId(/^pending-suggestion-/)).toHaveLength(1);
        const others = screen.getByTestId('pending-suggestions-others');
        expect(others).toHaveTextContent('and 1 more');
        expect(others).toHaveAttribute('title', 'Branch - BATHIL61G.COE');
    });

    it('falls back to the type of the action, else to its id', () => {
        const unnamed = { description_unitaire: 'No description available' };
        render(<PendingSuggestions {...maps} room={Infinity} suggestions={[['redispatch_EVAC_1', unnamed], ['6b1c-uuid', unnamed]]} />);
        const [redispatch, unknown] = screen.getAllByRole('listitem');
        expect(redispatch).toHaveTextContent('Redispatch');
        expect(redispatch).toHaveAttribute('title', 'redispatch_EVAC_1');
        expect(unknown).toHaveTextContent('6b1c-uuid');
    });
});

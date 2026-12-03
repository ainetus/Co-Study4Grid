// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import ActionName from './ActionName';
import type { ActionDetail } from '../types';

const names: Record<string, string> = {
    'VL_way_1271288345-400': 'MANDARINS 400kV',
    'G_1': 'WARANDE 400kV Solar',
    'G_2': 'WARANDE 400kV Wind Onshore',
    'G_3': 'Blayais 1',
    'G_4': 'Blayais 2',
};
const displayName = (id: string) => names[id] ?? id;

describe('ActionName', () => {
    it('reads an action by its card title, the id on hover and behind a copy button', () => {
        render(<ActionName id="open_coupler_VL_way_1271288345-400" displayName={displayName} testId="name" />);
        expect(screen.getByTestId('name')).toHaveTextContent('Coupling - MANDARINS 400kV');
        expect(screen.getByTestId('name')).toHaveAttribute('title', 'open_coupler_VL_way_1271288345-400');
        expect(screen.getByTestId('name')).toHaveAttribute('data-action-id', 'open_coupler_VL_way_1271288345-400');
        expect(screen.getByRole('button', { name: 'Copy action id open_coupler_VL_way_1271288345-400' })).toBeInTheDocument();
    });

    it('lists the elements a long title leaves out under the id', () => {
        const details: ActionDetail = {
            description_unitaire: 'Curtailment', rho_before: null, rho_after: null, max_rho: null, max_rho_line: '',
            is_rho_reduction: true,
            curtailment_details: ['G_1', 'G_2', 'G_3', 'G_4'].map(gen_name => ({ gen_name, voltage_level_id: null, curtailed_mw: 1 })),
        };
        render(<ActionName id="curtail_antenna_1" displayName={displayName} details={details} testId="name" />);
        expect(screen.getByTestId('name')).toHaveTextContent('Solar - WARANDE 400kV + Wind Onshore - WARANDE 400kV +2');
        expect(screen.getByTestId('name')).toHaveAttribute('title', 'curtail_antenna_1\n+ Blayais 1, Blayais 2');
    });

    it('reads an action that names nothing by its id, without a copy button', () => {
        render(<ActionName id="fb2a0db8-20cf-4ef7-940d-22dc59de7d9a" displayName={displayName} description="Ouverture OC" testId="name" />);
        expect(screen.getByTestId('name')).toHaveTextContent('fb2a0db8-20cf-4ef7-940d-22dc59de7d9a');
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
});

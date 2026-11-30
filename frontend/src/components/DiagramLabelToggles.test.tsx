// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import DiagramLabelToggles from './DiagramLabelToggles';

describe('DiagramLabelToggles', () => {
    it('flips the VL names', () => {
        const onToggleVlNames = vi.fn();
        render(<DiagramLabelToggles showVlNames onToggleVlNames={onToggleVlNames} />);
        const vl = screen.getByTestId('toggle-vl-names');
        expect(vl).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(vl);
        expect(onToggleVlNames).toHaveBeenCalledWith(false);
    });

    it('shows the toggle only when it is wired — the value labels have their switch top right', () => {
        render(<DiagramLabelToggles showVlNames={false} />);
        expect(screen.queryByTestId('toggle-vl-names')).toBeNull();
        expect(screen.queryByTestId('toggle-values')).toBeNull();
    });
});

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import FlowViewToggles from './FlowViewToggles';

const props = {
    tabId: 'contingency' as const,
    viewMode: 'network' as const,
    onViewModeChange: vi.fn(),
    metric: 'p' as const,
    onMetricChange: vi.fn(),
};

describe('FlowViewToggles', () => {
    it('stacks MW / Loading %, Flows / Impacts, then the value labels\' switch', () => {
        render(<FlowViewToggles {...props} values onValuesChange={vi.fn()} />);
        const column = screen.getByTestId('flow-view-toggles-contingency');
        expect([...column.children].map(c => c.getAttribute('data-testid'))).toEqual([
            'flow-metric-toggle-contingency', 'view-mode-toggle-contingency', 'values-switch-contingency',
        ]);
    });

    it('adds the Pins switch under Values where the pins are wired (the Contingency tab)', () => {
        const onPinsChange = vi.fn();
        const { rerender } = render(<FlowViewToggles {...props} values onValuesChange={vi.fn()} pins={false} onPinsChange={onPinsChange} />);
        const column = screen.getByTestId('flow-view-toggles-contingency');
        expect([...column.children].map(c => c.getAttribute('data-testid')).at(-1)).toBe('pins-switch-contingency');
        const sw = screen.getByRole('switch', { name: /Pins/ });
        expect(sw).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(sw);
        expect(onPinsChange).toHaveBeenCalledWith(true);
        rerender(<FlowViewToggles {...props} values onValuesChange={vi.fn()} />);
        expect(screen.queryByTestId('pins-switch-contingency')).toBeNull();
    });

    it('is a switch: on, its knob to the right; a click turns it off', () => {
        const onValuesChange = vi.fn();
        render(<FlowViewToggles {...props} values onValuesChange={onValuesChange} />);
        const sw = screen.getByRole('switch', { name: /Values/ });
        expect(sw).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByTestId('values-switch-knob-contingency').style.transform).toBe('translateX(14px)');
        fireEvent.click(sw);
        expect(onValuesChange).toHaveBeenCalledWith(false);
    });

    it('off, its knob to the left; a click turns it on', () => {
        const onValuesChange = vi.fn();
        render(<FlowViewToggles {...props} values={false} onValuesChange={onValuesChange} />);
        const sw = screen.getByTestId('values-switch-contingency');
        expect(sw).toHaveAttribute('aria-checked', 'false');
        expect(screen.getByTestId('values-switch-knob-contingency').style.transform).toBe('none');
        fireEvent.click(sw);
        expect(onValuesChange).toHaveBeenCalledWith(true);
    });

    it('keeps the switch on the N tab, which has no Impacts', () => {
        render(<FlowViewToggles {...props} tabId="n" impacts={false} onValuesChange={vi.fn()} />);
        expect(screen.queryByTestId('view-mode-toggle-n')).toBeNull();
        expect(screen.getByTestId('values-switch-n')).toBeInTheDocument();
    });

    it('shows no switch when the value labels are not wired', () => {
        render(<FlowViewToggles {...props} />);
        expect(screen.queryByRole('switch')).toBeNull();
    });
});

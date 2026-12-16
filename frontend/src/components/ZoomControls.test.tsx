// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ZoomControls from './ZoomControls';

describe('ZoomControls', () => {
    it('renders + / Unzoom / - in that order, each wired to its callback', () => {
        const onZoomIn = vi.fn();
        const onZoomOut = vi.fn();
        const onReset = vi.fn();
        render(<ZoomControls onZoomIn={onZoomIn} onZoomOut={onZoomOut} onReset={onReset} />);
        const buttons = screen.getByTestId('zoom-controls').querySelectorAll('button');
        expect([...buttons].map(b => b.textContent)).toEqual(['+', '🔍 Unzoom', '-']);
        fireEvent.click(screen.getByTitle('Zoom In'));
        fireEvent.click(screen.getByTitle('Zoom Out'));
        fireEvent.click(screen.getByText('🔍 Unzoom'));
        expect(onZoomIn).toHaveBeenCalledTimes(1);
        expect(onZoomOut).toHaveBeenCalledTimes(1);
        expect(onReset).toHaveBeenCalledTimes(1);
    });

    it('tells what Unzoom returns to on its tooltip', () => {
        render(<ZoomControls onZoomIn={vi.fn()} onZoomOut={vi.fn()} onReset={vi.fn()} resetTitle="Reset view to the whole map" />);
        expect(screen.getByText('🔍 Unzoom')).toHaveAttribute('title', 'Reset view to the whole map');
    });
});

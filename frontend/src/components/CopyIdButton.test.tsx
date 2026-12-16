// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import CopyIdButton from './CopyIdButton';

describe('CopyIdButton', () => {
    it('copies with the clipboard of the window it is in — a detached tab\'s popup has the focus', async () => {
        const frame = document.createElement('iframe');
        document.body.appendChild(frame);
        const popup = frame.contentWindow!;
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(popup.navigator, 'clipboard', { value: { writeText }, configurable: true });
        try {
            const container = popup.document.body.appendChild(popup.document.createElement('div'));
            render(<CopyIdButton value="VL_400" label="voltage level id" testId="copy" />, { container });
            const button = container.querySelector('[data-testid="copy"]') as HTMLElement;
            fireEvent.click(button);
            expect(writeText).toHaveBeenCalledWith('VL_400');
            await waitFor(() => expect(button.title).toBe('Copied'));
        } finally {
            frame.remove();
        }
    });
});

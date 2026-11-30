// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import GameTerminateDialog from './GameTerminateDialog';

afterEach(cleanup);

const mount = (over: Partial<React.ComponentProps<typeof GameTerminateDialog>> = {}) => {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(<GameTerminateDialog studyNumber={3} remaining={4} onCancel={onCancel} onConfirm={onConfirm} {...over} />);
  return { onCancel, onConfirm };
};

describe('GameTerminateDialog', () => {
  it('says what is kept and what is skipped', () => {
    mount();
    const dialog = screen.getByTestId('game-terminate-dialog');
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(dialog).toHaveTextContent('Study 3 is counted as it stands');
    expect(dialog).toHaveTextContent('4 remaining studies will be skipped');
  });

  it('speaks of one remaining study in the singular', () => {
    mount({ remaining: 1 });
    expect(screen.getByTestId('game-terminate-dialog')).toHaveTextContent('1 remaining study will be skipped');
  });

  it('confirms only through "Terminate session"', () => {
    const { onCancel, onConfirm } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Terminate session' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('"Keep playing" and Escape cancel', () => {
    const { onCancel, onConfirm } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Keep playing' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('starts on the safe choice, so Enter never ends a session by accident', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Keep playing' })).toHaveFocus();
  });
});

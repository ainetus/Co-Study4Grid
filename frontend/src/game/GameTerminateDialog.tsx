// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useRef } from 'react';
import { useModalKeyboard } from '../hooks/useModalKeyboard';
import { colors, radius, space, text } from '../styles/tokens';

interface GameTerminateDialogProps {
  /** 1-based number of the study being played. */
  studyNumber: number;
  /** Studies still to come after this one — the ones that will be skipped. */
  remaining: number;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * "End the session here?" — asked before Terminate commits the current study
 * and skips the rest. Above the HUD (9000) and the loading overlay (9500).
 * Focus starts on the safe choice, so Enter never ends a session by accident.
 */
export default function GameTerminateDialog({ studyNumber, remaining, onCancel, onConfirm }: GameTerminateDialogProps) {
  const keepPlayingRef = useRef<HTMLButtonElement>(null);
  const { containerRef, dialogProps } = useModalKeyboard({
    isOpen: true,
    onClose: onCancel,
    initialFocusRef: keepPlayingRef,
  });

  const button = (primary: boolean): React.CSSProperties => ({
    padding: `${space[2]} ${space[4]}`, borderRadius: radius.md, cursor: 'pointer',
    fontSize: text.sm, fontWeight: 700,
    ...(primary
      ? { background: colors.danger, color: colors.textOnBrand, border: 'none' }
      : { background: colors.surface, color: colors.textPrimary, border: `1px solid ${colors.border}` }),
  });

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9600, background: 'rgba(0,0,0,0.55)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <div
        ref={containerRef}
        {...dialogProps}
        aria-labelledby="game-terminate-title"
        data-testid="game-terminate-dialog"
        style={{
          background: colors.surfaceRaised, border: `1px solid ${colors.border}`,
          borderRadius: radius.lg, padding: space[5], maxWidth: 440, width: '90%', textAlign: 'center',
          boxShadow: '0 8px 32px rgba(0,0,0,0.3)',
        }}
      >
        <h3 id="game-terminate-title" style={{ margin: `0 0 ${space[2]}`, fontSize: text.lg, color: colors.textPrimary }}>
          End the session here?
        </h3>
        <p style={{ margin: `0 0 ${space[4]}`, fontSize: text.sm, lineHeight: 1.5, color: colors.textSecondary }}>
          Study {studyNumber} is counted as it stands, and the{' '}
          <strong>{remaining} remaining {remaining === 1 ? 'study' : 'studies'}</strong> will be skipped.
          You go straight to your results — this cannot be undone.
        </p>
        <div style={{ display: 'flex', gap: space[2], justifyContent: 'center' }}>
          <button ref={keepPlayingRef} onClick={onCancel} style={button(false)}>
            Keep playing
          </button>
          <button onClick={onConfirm} style={button(true)}>
            Terminate session
          </button>
        </div>
      </div>
    </div>
  );
}

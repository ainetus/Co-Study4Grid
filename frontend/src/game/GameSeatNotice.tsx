// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { colors, space, text, radius } from '../styles/tokens';
import { GAME_HUD_HEIGHT } from './GameHud';

interface GameSeatNoticeProps {
  onDismiss: () => void;
}

/**
 * Banner under the HUD after the multi-player server ended the player's seat
 * mid-study and the game reloaded the study (`useGameSession`). It stays
 * until the player closes it or the next study starts: the workspace's own
 * notices are cleared by every study load, so it lives in the game shell.
 */
export default function GameSeatNotice({ onDismiss }: GameSeatNoticeProps) {
  return (
    <div
      role="status"
      data-testid="game-seat-notice"
      style={{
        position: 'fixed', top: GAME_HUD_HEIGHT + 8, left: '50%',
        transform: 'translateX(-50%)', zIndex: 9600, maxWidth: 640,
        display: 'flex', alignItems: 'center', gap: space[2],
        padding: `${space[2]} ${space[3]}`, borderRadius: radius.lg,
        background: colors.warningSoft, border: `1px solid ${colors.warningBorder}`,
        color: colors.warningText, fontSize: text.sm, boxSizing: 'border-box',
      }}
    >
      <span style={{ fontSize: text.lg }}>🔄</span>
      <div style={{ minWidth: 0 }}>
        Your seat on the game server had ended (inactivity or a server restart), so this
        study was reloaded with the time you had left. Simulate and star your actions again.
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        style={{
          marginLeft: space[1], background: 'transparent', border: 'none',
          color: colors.warningText, cursor: 'pointer', fontSize: text.md,
        }}
      >
        ✕
      </button>
    </div>
  );
}

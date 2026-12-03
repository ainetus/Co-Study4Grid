// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useEffect, useState } from 'react';
import { api, type SeatsInfo } from '../api';
import { colors, space, text } from '../styles/tokens';

/** How often the start screen re-reads the seats while it is open. */
export const SEATS_POLL_MS = 15_000;

interface GameSeatsLineProps {
  /** Network of the session's first study: a seat's size depends on the grid. */
  networkPath: string | undefined;
}

/**
 * Seats left on a multi-player server for the selected set, under the Start
 * button. Renders nothing on a single-player server (`api.getSeats` → null)
 * or when the server cannot be asked.
 */
export default function GameSeatsLine({ networkPath }: GameSeatsLineProps) {
  const [read, setRead] = useState<{ path: string; info: SeatsInfo | null } | null>(null);

  useEffect(() => {
    if (!networkPath) return;
    let cancelled = false;
    const poll = () => {
      api.getSeats(networkPath)
        .then((info) => { if (!cancelled) setRead({ path: networkPath, info }); })
        .catch(() => { if (!cancelled) setRead({ path: networkPath, info: null }); });
    };
    poll();
    const id = window.setInterval(poll, SEATS_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [networkPath]);

  const info = read && read.path === networkPath ? read.info : null;
  if (!info) return null;
  const playing = `${info.players} player${info.players === 1 ? '' : 's'} on the server`;
  const full = info.seats_left === 0;
  return (
    <div data-testid="game-seats" style={{
      marginTop: space[2], fontSize: text.xs,
      color: full ? colors.dangerStrong : colors.textTertiary,
    }}>
      {full
        ? `🪑 No seat left for this set right now (${playing}). Try again in a few minutes, `
          + 'or use “Duplicate this Space” for a copy of your own.'
        : `🪑 ${info.seats_left} seat${info.seats_left === 1 ? '' : 's'} left for this set (${playing}).`}
    </div>
  );
}

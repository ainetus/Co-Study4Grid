// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import GameSeatsLine, { SEATS_POLL_MS } from './GameSeatsLine';

const mockApi = vi.hoisted(() => ({ getSeats: vi.fn() }));
vi.mock('../api', () => ({ api: mockApi }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('GameSeatsLine', () => {
  it('tells the seats left for the set', async () => {
    mockApi.getSeats.mockResolvedValue({ players: 1, seats_left: 1, seated: false });
    render(<GameSeatsLine networkPath="data/fr/network.xiidm" />);
    expect(await screen.findByTestId('game-seats'))
      .toHaveTextContent('1 seat left for this set (1 player on the server)');
    expect(mockApi.getSeats).toHaveBeenCalledWith('data/fr/network.xiidm');
  });

  it('says when the set has no seat left', async () => {
    mockApi.getSeats.mockResolvedValue({ players: 7, seats_left: 0, seated: false });
    render(<GameSeatsLine networkPath="data/eu/network.xiidm" />);
    expect(await screen.findByTestId('game-seats')).toHaveTextContent('No seat left for this set right now');
  });

  it('shows nothing on a single-player server or when the server cannot be asked', async () => {
    mockApi.getSeats.mockResolvedValueOnce(null);
    const { rerender } = render(<GameSeatsLine networkPath="a.xiidm" />);
    await act(async () => {});
    expect(screen.queryByTestId('game-seats')).toBeNull();
    mockApi.getSeats.mockRejectedValueOnce(new Error('offline'));
    rerender(<GameSeatsLine networkPath="b.xiidm" />);
    await act(async () => {});
    expect(screen.queryByTestId('game-seats')).toBeNull();
  });

  it('asks nothing while no study has a network yet', async () => {
    render(<GameSeatsLine networkPath={undefined} />);
    await act(async () => {});
    expect(mockApi.getSeats).not.toHaveBeenCalled();
    expect(screen.queryByTestId('game-seats')).toBeNull();
  });

  it('reads the seats again while the screen stays open', async () => {
    vi.useFakeTimers();
    mockApi.getSeats.mockResolvedValue({ players: 0, seats_left: 7, seated: false });
    render(<GameSeatsLine networkPath="a.xiidm" />);
    await act(async () => {});
    mockApi.getSeats.mockResolvedValue({ players: 1, seats_left: 6, seated: false });
    await act(async () => { vi.advanceTimersByTime(SEATS_POLL_MS); });
    expect(mockApi.getSeats).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('game-seats')).toHaveTextContent('6 seats left');
  });
});

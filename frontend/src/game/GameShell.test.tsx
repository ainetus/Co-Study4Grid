// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import GameShell from './GameShell';
import type { GameSessionState } from './useGameSession';
import type { GameSessionConfig, GameStudy } from './types';

vi.mock('../App', () => ({ default: () => <div data-testid="app-stub" /> }));

let session: GameSessionState;
vi.mock('./useGameSession', () => ({ useGameSession: () => session }));

const study = (id: string): GameStudy => ({
  id, label: `Study ${id}`, networkPath: 'n.xiidm', actionFilePath: 'a.json',
  contingencyElementId: `ctg_${id}`,
});

const CONFIG: GameSessionConfig = {
  sessionName: 'S', timerSeconds: 300, maxActions: 3,
  studies: [study('a'), study('b'), study('c')],
};

const state = (over: Partial<GameSessionState> = {}): GameSessionState => ({
  phase: 'playing', config: CONFIG, currentIndex: 0, secondsLeft: 200,
  snapshot: { contingencyElementIds: [], baselineMaxRho: null, chosenActions: [], simulatedActionIds: [] } as never,
  results: [], sessionLog: null, loadError: null, noveltyToast: null, seatNotice: false,
  startSession: vi.fn(), advance: vi.fn(), terminate: vi.fn(), quit: vi.fn(),
  dismissNoveltyToast: vi.fn(), dismissSeatNotice: vi.fn(), retryStudy: vi.fn(), finishEarly: vi.fn(),
  ...over,
});

const dialog = () => screen.queryByTestId('game-terminate-dialog');

describe('GameShell — seat notice', () => {
  afterEach(cleanup);

  it('tells the player their study was reloaded, until they close it', () => {
    session = state({ seatNotice: true });
    render(<GameShell />);
    expect(screen.getByTestId('game-seat-notice')).toHaveTextContent('reloaded with the time you had left');
    fireEvent.click(within(screen.getByTestId('game-seat-notice')).getByRole('button', { name: 'Dismiss' }));
    expect(session.dismissSeatNotice).toHaveBeenCalled();
  });

  it('stays hidden without a reload', () => {
    session = state();
    render(<GameShell />);
    expect(screen.queryByTestId('game-seat-notice')).toBeNull();
  });
});

describe('GameShell — a replay', () => {
  afterEach(cleanup);

  it('starts the game it is given, without the config screen', () => {
    session = state({ phase: 'config', config: null });
    render(<GameShell />);
    window.dispatchEvent(new CustomEvent('cs4g:start-game', { detail: CONFIG }));
    expect(session.startSession).toHaveBeenCalledWith(CONFIG);
  });
});

describe('GameShell — Terminate', () => {
  beforeEach(() => { session = state(); });
  afterEach(cleanup);

  it('asks for confirmation first: nothing is terminated by the click alone', () => {
    const { rerender } = render(<GameShell />);
    expect(dialog()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Terminate' }));
    expect(dialog()).toHaveTextContent('Study 1');
    expect(dialog()).toHaveTextContent('2 remaining studies');
    expect(session.terminate).not.toHaveBeenCalled();
    rerender(<GameShell />);
    expect(dialog()).not.toBeNull();
  });

  it('"Keep playing" closes the dialog and the session goes on', () => {
    render(<GameShell />);
    fireEvent.click(screen.getByRole('button', { name: 'Terminate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep playing' }));
    expect(dialog()).toBeNull();
    expect(session.terminate).not.toHaveBeenCalled();
  });

  it('confirming ends the session once, and closes the dialog', () => {
    render(<GameShell />);
    fireEvent.click(screen.getByRole('button', { name: 'Terminate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Terminate session' }));
    expect(session.terminate).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it('closes when the timer moves the session to the next study under it', () => {
    const { rerender } = render(<GameShell />);
    fireEvent.click(screen.getByRole('button', { name: 'Terminate' }));
    expect(dialog()).not.toBeNull();
    session = state({ currentIndex: 1 });
    rerender(<GameShell />);
    expect(dialog()).toBeNull();
    // …and does not come back when a later session reaches the first study again.
    session = state({ currentIndex: 0 });
    rerender(<GameShell />);
    expect(dialog()).toBeNull();
  });

  it('closes when the session is quit while it is open', () => {
    const { rerender } = render(<GameShell />);
    fireEvent.click(screen.getByRole('button', { name: 'Terminate' }));
    session = state({ phase: 'config', config: null });
    rerender(<GameShell />);
    session = state();
    rerender(<GameShell />);
    expect(dialog()).toBeNull();
  });

  it('is not offered on the last study, where "Next study" already ends the session', () => {
    session = state({ currentIndex: 2 });
    render(<GameShell />);
    expect(screen.queryByRole('button', { name: 'Terminate' })).toBeNull();
    expect(screen.getByRole('button', { name: /Next study/ })).toBeInTheDocument();
  });
});

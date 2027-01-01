// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { api } from '../api';
import type { LogGameSolutionResponse, SaveGameSessionRecordRequest } from '../types';
import { interactionLogger } from '../utils/interactionLogger';
import { noteSessionSeated, signalSessionExpired } from '../utils/playerSession';
import { gameBridge } from './gameBridge';
import { useGameSession } from './useGameSession';
import { notifications, notifyError } from '../utils/notifications';
import type { ChosenActionRecord, GameSessionConfig, GameStudy } from './types';

vi.mock('../api', () => ({
  api: { logGameSolution: vi.fn(), saveGameSessionRecord: vi.fn() },
}));

const logGameSolution = vi.mocked(api.logGameSolution);
const saveGameSessionRecord = vi.mocked(api.saveGameSessionRecord);

/** The session-record versions sent so far, in order. */
const savedRecords = (): SaveGameSessionRecordRequest[] =>
  saveGameSessionRecord.mock.calls.map(([payload]) => payload);

function study(id: string): GameStudy {
  return {
    id,
    label: `Study ${id}`,
    networkPath: 'net.xiidm',
    actionFilePath: 'actions.json',
    contingencyElementId: `ctg_${id}`,
    contingencyLabel: `Contingency ${id}`,
  };
}

const CONFIG: GameSessionConfig = {
  sessionName: 'Test session',
  player: 'tester',
  // Large timer so the per-second countdown never auto-advances mid-test.
  timerSeconds: 600,
  maxActions: 3,
  studies: [study('s1'), study('s2'), study('s3')],
};

function logResponse(over: Partial<LogGameSolutionResponse> = {}): LogGameSolutionResponse {
  return {
    stored: true,
    duplicate: false,
    context_key: 'net__ctg',
    signature: 'action:a',
    novelty: { new_proposition: false, new_levers: [], effective: true, bonus_points: 0 },
    frequencies: [
      { action_id: 'a', description: null, signatures: ['action:a'], count: 2, total: 4, share: 0.5 },
    ],
    context_stats: { distinct_propositions: 3, total_retentions: 5 },
    ...over,
  };
}

describe('useGameSession', () => {
  beforeEach(() => {
    // App is not mounted in this unit test, so no loader is registered with
    // the bridge — stub the load so each study reaches the "playing" phase.
    vi.spyOn(gameBridge, 'loadStudy').mockResolvedValue(undefined);
    gameBridge.reset();
    logGameSolution.mockReset();
    logGameSolution.mockResolvedValue(logResponse());
    saveGameSessionRecord.mockReset();
    saveGameSessionRecord.mockResolvedValue({
      stored: true, record_key: 'tester/test_session__id.json', version: 1, final: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    gameBridge.reset();
    noteSessionSeated();
  });

  it('counts the seconds of the clock, those a busy page missed included', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useGameSession());
    await act(async () => {
      result.current.startSession(CONFIG);
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(result.current.secondsLeft).toBe(598);

    // Three seconds and a half without a timer: a large network being drawn.
    vi.setSystemTime(Date.now() + 3500);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(result.current.secondsLeft).toBe(594);
    // Back on the study's own seconds, whenever that timer ran.
    await act(async () => { await vi.advanceTimersByTimeAsync(499); });
    expect(result.current.secondsLeft).toBe(594);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(result.current.secondsLeft).toBe(593);
  });

  describe('a seat the multi-player server ended', () => {
    it('reloads the study, its timer resuming where it was', async () => {
      vi.useFakeTimers();
      const { result } = renderHook(() => useGameSession());
      await act(async () => {
        result.current.startSession(CONFIG);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.phase).toBe('playing');
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(result.current.secondsLeft).toBe(595);
      const loads = vi.mocked(gameBridge.loadStudy).mock.calls.length;

      await act(async () => {
        signalSessionExpired();
        // The request that met the ended seat fails too.
        notifyError('Request failed with status code 410');
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(gameBridge.loadStudy).toHaveBeenCalledTimes(loads + 1);
      expect(result.current.seatNotice).toBe(true);
      expect(notifications.getSnapshot().filter((n) => n.severity === 'error')).toEqual([]);
      expect(vi.mocked(gameBridge.loadStudy).mock.calls.at(-1)?.[0].id).toBe('s1');
      expect(result.current.phase).toBe('playing');
      expect(result.current.currentIndex).toBe(0);
      expect(result.current.secondsLeft).toBe(595);
      const started = interactionLogger.getLog().filter((e) => e.type === 'game_study_started');
      expect(started.map((e) => e.details.reload_reason)).toEqual([null, 'session_expired']);
    });

    it('keeps the time left for a Retry after a failed reload', async () => {
      vi.useFakeTimers();
      const { result } = renderHook(() => useGameSession());
      await act(async () => {
        result.current.startSession(CONFIG);
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      vi.mocked(gameBridge.loadStudy).mockRejectedValueOnce(new Error('Every seat is taken'));
      await act(async () => {
        signalSessionExpired();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.phase).toBe('loading');
      expect(result.current.loadError).toBe('Every seat is taken');
      await act(async () => {
        result.current.retryStudy();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.phase).toBe('playing');
      expect(result.current.secondsLeft).toBe(597);
    });

    it('keeps the banner until it is closed, the next study starts or the game is quit', async () => {
      vi.useFakeTimers();
      const { result } = renderHook(() => useGameSession());
      const expire = async () => {
        await act(async () => {
          signalSessionExpired();
          await vi.advanceTimersByTimeAsync(0);
        });
        noteSessionSeated();
      };
      await act(async () => {
        result.current.startSession(CONFIG);
        await vi.advanceTimersByTimeAsync(0);
      });
      await expire();
      expect(result.current.seatNotice).toBe(true);
      act(() => result.current.dismissSeatNotice());
      expect(result.current.seatNotice).toBe(false);

      await expire();
      expect(result.current.seatNotice).toBe(true);
      await act(async () => {
        result.current.advance();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.currentIndex).toBe(1);
      expect(result.current.seatNotice).toBe(false);

      await expire();
      expect(result.current.seatNotice).toBe(true);
      act(() => result.current.quit());
      expect(result.current.seatNotice).toBe(false);
    });

    it('does nothing before the game is playing', async () => {
      const { result } = renderHook(() => useGameSession());
      act(() => signalSessionExpired());
      expect(result.current.phase).toBe('config');
      expect(gameBridge.loadStudy).not.toHaveBeenCalled();
    });
  });

  /** Publish the player's chosen actions for the current study, then commit. */
  async function playAndAdvance(
    result: { current: ReturnType<typeof useGameSession> },
    rho: number,
    chosenActions?: ChosenActionRecord[],
    monitoringFactor?: number,
  ) {
    act(() => {
      gameBridge.publishSnapshot({
        contingencyElementIds: [],
        baselineMaxRho: 1.3,
        chosenActions: chosenActions
          ?? [{ actionId: 'a', maxRho: rho, solved: rho < 1.0 }],
        monitoringFactor,
      });
    });
    await act(async () => {
      result.current.advance();
    });
  }

  it('hands the session\'s first-guess lock to the bridge (off unless the config asks)', async () => {
    const { result } = renderHook(() => useGameSession());
    await act(async () => { result.current.startSession({ ...CONFIG, requireFirstGuess: true }); });
    expect(gameBridge.getRequireFirstGuess()).toBe(true);
    await act(async () => { result.current.startSession(CONFIG); });
    expect(gameBridge.getRequireFirstGuess()).toBe(false);
  });

  it('records EVERY study — including the last one — in the final log', async () => {
    const { result } = renderHook(() => useGameSession());

    await act(async () => {
      result.current.startSession(CONFIG);
    });
    await waitFor(() => expect(result.current.phase).toBe('playing'));
    expect(result.current.currentIndex).toBe(0);

    // Study 1 (solved) → advance to study 2.
    await playAndAdvance(result, 0.9);
    await waitFor(() => expect(result.current.currentIndex).toBe(1));
    await waitFor(() => expect(result.current.phase).toBe('playing'));

    // Study 2 (unsolved) → advance to study 3.
    await playAndAdvance(result, 1.1);
    await waitFor(() => expect(result.current.currentIndex).toBe(2));
    await waitFor(() => expect(result.current.phase).toBe('playing'));

    // Study 3 is the LAST one: committing it ends the session and builds the
    // log on the next synchronous line. This is exactly the case the
    // resultsRef timing bug used to drop.
    await playAndAdvance(result, 0.7);
    await waitFor(() => expect(result.current.phase).toBe('results'));

    const log = result.current.sessionLog!;
    expect(log).not.toBeNull();
    expect(log.studies).toHaveLength(3);
    expect(log.studies.map((s) => s.studyId)).toEqual(['s1', 's2', 's3']);

    // The last study's recorded outcome must be present and correct.
    const last = log.studies[2];
    expect(last.studyId).toBe('s3');
    expect(last.finalMaxRho).toBeCloseTo(0.7);
    expect(last.solved).toBe(true);

    // And the per-study solved flags survive for all three.
    expect(log.studies.map((s) => s.solved)).toEqual([true, false, true]);
    expect(log.config.nStudies).toBe(3);
  });

  it('judges each study against the monitoring factor it ran with', async () => {
    const { result } = renderHook(() => useGameSession());
    await act(async () => {
      result.current.startSession(CONFIG);
    });
    await waitFor(() => expect(result.current.phase).toBe('playing'));

    // 97 %: under the thermal limit, past the 95 % monitoring factor → not won.
    await playAndAdvance(result, 0.97, undefined, 0.95);
    await waitFor(() => expect(result.current.currentIndex).toBe(1));
    await waitFor(() => expect(result.current.phase).toBe('playing'));
    await playAndAdvance(result, 0.94, undefined, 0.95);
    await waitFor(() => expect(result.current.currentIndex).toBe(2));
    await waitFor(() => expect(result.current.phase).toBe('playing'));
    // No factor published → judged against the thermal limit, 1.0.
    await playAndAdvance(result, 0.97);
    await waitFor(() => expect(result.current.phase).toBe('results'));

    const studies = result.current.sessionLog!.studies;
    expect(studies.map((s) => s.solved)).toEqual([false, true, true]);
    expect(studies.map((s) => s.monitoringFactor)).toEqual([0.95, 0.95, 1]);
  });

  it('capitalises the retained proposition at each study commit', async () => {
    const { result } = renderHook(() => useGameSession());
    await act(async () => { result.current.startSession(CONFIG); });
    await waitFor(() => expect(result.current.phase).toBe('playing'));

    await playAndAdvance(result, 0.9);
    await waitFor(() => expect(logGameSolution).toHaveBeenCalledTimes(1));
    expect(logGameSolution).toHaveBeenCalledWith(expect.objectContaining({
      player: 'tester',
      session_name: 'Test session',
      study_id: 's1',
      network_path: 'net.xiidm',
      contingency_id: 'ctg_s1',
      solved: true,
      actions: [expect.objectContaining({ action_id: 'a' })],
    }));
  });

  it('skips the log when the player retained no action', async () => {
    const { result } = renderHook(() => useGameSession());
    await act(async () => { result.current.startSession(CONFIG); });
    await waitFor(() => expect(result.current.phase).toBe('playing'));

    await playAndAdvance(result, 0.9, []);
    await waitFor(() => expect(result.current.currentIndex).toBe(1));
    expect(logGameSolution).not.toHaveBeenCalled();
  });

  it('merges the async feedback into the study result and the final log', async () => {
    logGameSolution.mockResolvedValue(logResponse({
      novelty: { new_proposition: true, new_levers: ['action:a'], effective: true, bonus_points: 20 },
    }));
    const shortConfig = { ...CONFIG, studies: [study('s1')] };
    const { result } = renderHook(() => useGameSession());
    await act(async () => { result.current.startSession(shortConfig); });
    await waitFor(() => expect(result.current.phase).toBe('playing'));

    // Committing the only study ends the session; the feedback response
    // lands AFTER the results phase and must still reach the derived log.
    await playAndAdvance(result, 0.9);
    await waitFor(() => expect(result.current.phase).toBe('results'));
    await waitFor(() =>
      expect(result.current.sessionLog?.studies[0].solutionFeedback).toBeDefined());

    const feedback = result.current.sessionLog!.studies[0].solutionFeedback!;
    expect(feedback.novelty).toEqual({
      newProposition: true, newLevers: ['action:a'], effective: true, bonusPoints: 20,
    });
    expect(feedback.frequencies[0]).toMatchObject({ actionId: 'a', count: 2, total: 4 });

    // A new proposition also raises the in-play novelty toast.
    expect(result.current.noveltyToast?.novelty.bonusPoints).toBe(20);
    act(() => { result.current.dismissNoveltyToast(); });
    expect(result.current.noveltyToast).toBeNull();
  });

  it('does not toast a novel proposition whose actions were not effective', async () => {
    logGameSolution.mockResolvedValue(logResponse({
      novelty: { new_proposition: true, new_levers: ['action:a'], effective: false, bonus_points: 0 },
    }));
    const { result } = renderHook(() => useGameSession());
    await act(async () => { result.current.startSession(CONFIG); });
    await waitFor(() => expect(result.current.phase).toBe('playing'));

    await playAndAdvance(result, 0.9);
    await waitFor(() =>
      expect(result.current.results[0]?.solutionFeedback).toBeDefined());
    expect(result.current.results[0].solutionFeedback!.novelty.bonusPoints).toBe(0);
    expect(result.current.noveltyToast).toBeNull();
  });

  it('keeps the game running when the solution log fails', async () => {
    logGameSolution.mockRejectedValue(new Error('backend down'));
    const { result } = renderHook(() => useGameSession());
    await act(async () => { result.current.startSession(CONFIG); });
    await waitFor(() => expect(result.current.phase).toBe('playing'));

    await playAndAdvance(result, 0.9);
    await waitFor(() => expect(result.current.currentIndex).toBe(1));
    await waitFor(() => expect(result.current.phase).toBe('playing'));
    expect(result.current.results[0].solutionFeedback).toBeUndefined();
    expect(result.current.noveltyToast).toBeNull();
  });

  // QW24: mid-session load failure must be recoverable, and must not destroy
  // the results already committed.
  it('retryStudy re-attempts a study that failed to load', async () => {
    const loadSpy = vi.spyOn(gameBridge, 'loadStudy')
      .mockRejectedValueOnce(new Error('backend down'))
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useGameSession());

    await act(async () => { result.current.startSession(CONFIG); });
    // First load failed → stuck on the loading screen with an error.
    expect(result.current.phase).toBe('loading');
    expect(result.current.loadError).toBe('backend down');

    await act(async () => { result.current.retryStudy(); });
    expect(result.current.phase).toBe('playing');
    expect(result.current.loadError).toBeNull();
    expect(loadSpy).toHaveBeenCalledTimes(2);
  });

  describe('terminate', () => {
    it('commits the current study as it stands and ends the session, skipping the rest', async () => {
      const loadSpy = vi.spyOn(gameBridge, 'loadStudy').mockResolvedValue(undefined);
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(CONFIG); });
      await playAndAdvance(result, 0.9); // study 1 committed, study 2 playing
      await waitFor(() => expect(result.current.currentIndex).toBe(1));
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      expect(loadSpy).toHaveBeenCalledTimes(2);

      act(() => {
        gameBridge.publishSnapshot({
          contingencyElementIds: [],
          baselineMaxRho: 1.3,
          chosenActions: [{ actionId: 'b', maxRho: 0.8, solved: true }],
        });
      });
      await act(async () => { result.current.terminate(); });
      await waitFor(() => expect(result.current.phase).toBe('results'));

      // Study 2 is in the log (it was being played), study 3 never loads.
      const log = result.current.sessionLog!;
      expect(log.studies.map((s) => s.studyId)).toEqual(['s1', 's2']);
      expect(log.studies[1].finalMaxRho).toBeCloseTo(0.8);
      expect(log.studies[1].timedOut).toBe(false);
      // The skipped study is only visible as nStudies > studies played.
      expect(log.config.nStudies).toBe(3);
      expect(loadSpy).toHaveBeenCalledTimes(2);
    });

    it('journals the commit as a terminate and the session as terminated — the study after never starts', async () => {
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(CONFIG); });
      await playAndAdvance(result, 0.9);
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await act(async () => { result.current.terminate(); });
      await waitFor(() => expect(result.current.phase).toBe('results'));

      const log = interactionLogger.getLog();
      const commits = log.filter((e) => e.type === 'game_study_committed');
      expect(commits.map((e) => e.details.trigger)).toEqual(['next', 'terminate']);
      expect(commits[1].details).toMatchObject({ study_id: 's2', study_index: 1 });
      const finished = log.filter((e) => e.type === 'game_session_finished');
      expect(finished).toHaveLength(1);
      expect(finished[0].details).toEqual({ reason: 'terminated', n_studies_played: 2, n_studies_total: 3 });
      expect(log.some((e) => e.type === 'game_study_started' && e.details.study_id === 's3')).toBe(false);
    });

    it('capitalises the committed study like a "Next" does', async () => {
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(CONFIG); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      act(() => {
        gameBridge.publishSnapshot({
          contingencyElementIds: [],
          baselineMaxRho: 1.3,
          chosenActions: [{ actionId: 'a', maxRho: 0.9, solved: true }],
        });
      });
      await act(async () => { result.current.terminate(); });
      await waitFor(() => expect(result.current.phase).toBe('results'));
      expect(logGameSolution).toHaveBeenCalledTimes(1);
      expect(result.current.sessionLog!.studies).toHaveLength(1);
    });

    it('does nothing outside the playing phase', async () => {
      const { result } = renderHook(() => useGameSession());
      act(() => { result.current.terminate(); });
      expect(result.current.phase).toBe('config');
      expect(result.current.results).toHaveLength(0);
    });
  });

  it('finishEarly ends the session with the already-committed results (no data loss)', async () => {
    vi.spyOn(gameBridge, 'loadStudy')
      .mockResolvedValueOnce(undefined)            // study 1 loads
      .mockRejectedValue(new Error('backend down')); // study 2 fails
    const { result } = renderHook(() => useGameSession());

    await act(async () => { result.current.startSession(CONFIG); });
    await playAndAdvance(result, 0.8); // commit study 1, then study 2's load fails
    expect(result.current.phase).toBe('loading');
    expect(result.current.loadError).toBe('backend down');
    expect(result.current.results).toHaveLength(1);

    await act(async () => { result.current.finishEarly(); });
    expect(result.current.phase).toBe('results');
    const log = result.current.sessionLog;
    expect(log).not.toBeNull();
    expect(log!.studies).toHaveLength(1);
    expect(log!.studies[0].studyId).toBe('s1');
  });

  describe('session record', () => {
    afterEach(() => {
      interactionLogger.holdScope(false);
      interactionLogger.clear();
    });

    // Recording is a Start-screen option, off by default (France 2025 imposes it).
    const RECORDED: GameSessionConfig = { ...CONFIG, recordSession: true };
    const types = (record: SaveGameSessionRecordRequest) => record.interaction_log.map((e) => e.type);

    it('saves nothing when the session is not recorded (the default)', async () => {
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(CONFIG); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await playAndAdvance(result, 0.9);
      await waitFor(() => expect(result.current.currentIndex).toBe(1));
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await act(async () => { result.current.terminate(); });
      await waitFor(() => expect(result.current.phase).toBe('results'));
      // Study 1's retained action went to the solution base; nothing to the records.
      await waitFor(() => expect(logGameSolution).toHaveBeenCalledTimes(1));
      expect(saveGameSessionRecord).not.toHaveBeenCalled();
      // The log still says the game was not recorded.
      const started = interactionLogger.getLog().find((e) => e.type === 'game_session_started')!;
      expect(started.details.record_session).toBe(false);
    });

    it('saves nothing before the first study is committed', async () => {
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(RECORDED); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      act(() => { result.current.quit(); });
      await act(async () => { result.current.startSession(RECORDED); });
      vi.mocked(gameBridge.loadStudy).mockRejectedValueOnce(new Error('backend down'));
      await act(async () => { result.current.quit(); result.current.startSession(RECORDED); });
      await act(async () => { result.current.finishEarly(); });
      expect(result.current.phase).toBe('results');
      expect(saveGameSessionRecord).not.toHaveBeenCalled();
    });

    it('saves the game so far at each Next, then the final version on the results screen', async () => {
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(RECORDED); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));

      await playAndAdvance(result, 0.9);
      await waitFor(() => expect(saveGameSessionRecord).toHaveBeenCalledTimes(1));
      const [v1] = savedRecords();
      expect(v1).toMatchObject({
        player: 'tester', session_name: 'Test session', version: 1, status: 'in_progress',
        n_studies_committed: 1, n_studies_total: 3,
      });
      expect(v1.session_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(v1.session_log.studies.map((s) => s.studyId)).toEqual(['s1']);
      // Everything up to the Next — and nothing of the study after it.
      expect(types(v1)[0]).toBe('game_session_started');
      expect(types(v1).at(-1)).toBe('game_study_committed');
      expect(types(v1).filter((t) => t === 'game_study_started')).toHaveLength(1);

      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await playAndAdvance(result, 1.1);
      await waitFor(() => expect(saveGameSessionRecord).toHaveBeenCalledTimes(2));
      const v2 = savedRecords()[1];
      expect(v2).toMatchObject({ session_id: v1.session_id, version: 2, status: 'in_progress', n_studies_committed: 2 });
      expect(v2.session_log.studies.map((s) => s.studyId)).toEqual(['s1', 's2']);
      // The whole game so far, study 1 included — with its solution feedback,
      // which landed while study 2 was played.
      expect(v2.interaction_log.slice(0, v1.interaction_log.length)).toEqual(v1.interaction_log);
      expect(types(v2).filter((t) => t === 'game_study_committed')).toHaveLength(2);
      expect(types(v2)).toContain('game_solution_logged');
      expect(v2.session_log.studies[0].solutionFeedback).toBeDefined();

      // The last study's commit goes straight to the results screen: the final version…
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await playAndAdvance(result, 0.7);
      await waitFor(() => expect(result.current.phase).toBe('results'));
      await waitFor(() => expect(saveGameSessionRecord).toHaveBeenCalledTimes(4));
      const v3 = savedRecords()[2];
      expect(v3).toMatchObject({ session_id: v1.session_id, version: 3, status: 'completed', n_studies_committed: 3 });
      expect(types(v3).at(-1)).toBe('game_session_finished');
      // …saved again once the last study's solution feedback is in.
      const v4 = savedRecords()[3];
      expect(v4).toMatchObject({ session_id: v1.session_id, version: 4, status: 'completed', n_studies_committed: 3 });
      expect(v4.session_log).toEqual(expect.objectContaining({
        endedAt: result.current.sessionLog!.endedAt, studies: result.current.sessionLog!.studies,
      }));
      expect(v4.session_log.studies[2].solutionFeedback).toBeDefined();
    });

    it('saves a version when the timer runs out', async () => {
      vi.useFakeTimers();
      const { result } = renderHook(() => useGameSession());
      await act(async () => {
        result.current.startSession({ ...RECORDED, timerSeconds: 5 });
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(savedRecords()).toHaveLength(1);
      const [v1] = savedRecords();
      expect(v1).toMatchObject({ version: 1, status: 'in_progress', n_studies_committed: 1 });
      expect(v1.session_log.studies[0].timedOut).toBe(true);
      expect(v1.interaction_log.find((e) => e.type === 'game_study_committed')!.details.trigger).toBe('timeout');
    });

    it('Terminate saves the final version at once', async () => {
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(RECORDED); });
      await playAndAdvance(result, 0.9);
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await act(async () => { result.current.terminate(); });
      await waitFor(() => expect(saveGameSessionRecord).toHaveBeenCalledTimes(2));
      const final = savedRecords()[1];
      expect(final).toMatchObject({ version: 2, status: 'terminated', n_studies_committed: 2, n_studies_total: 3 });
      expect(types(final).filter((t) => t === 'game_study_committed')).toHaveLength(2);
      expect(types(final).at(-1)).toBe('game_session_finished');
    });

    it('re-saves the final version when the last solution feedback lands after the end', async () => {
      let answer: (r: LogGameSolutionResponse) => void = () => {};
      logGameSolution.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession({ ...RECORDED, studies: [study('s1')] }); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await playAndAdvance(result, 0.9);
      await waitFor(() => expect(saveGameSessionRecord).toHaveBeenCalledTimes(1));
      expect(savedRecords()[0]).toMatchObject({ version: 1, status: 'completed' });
      expect(savedRecords()[0].session_log.studies[0].solutionFeedback).toBeUndefined();

      await act(async () => { answer(logResponse()); });
      await waitFor(() => expect(saveGameSessionRecord).toHaveBeenCalledTimes(2));
      const final = savedRecords()[1];
      expect(final).toMatchObject({ version: 2, status: 'completed' });
      expect(final.session_log.studies[0].solutionFeedback).toBeDefined();
      expect(types(final)).toContain('game_solution_logged');
    });

    it('gives each game its own record', async () => {
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(RECORDED); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await playAndAdvance(result, 0.9);
      await waitFor(() => expect(saveGameSessionRecord).toHaveBeenCalledTimes(1));
      act(() => { result.current.quit(); }); // abandoning keeps the last version
      await act(async () => { result.current.startSession(RECORDED); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await playAndAdvance(result, 0.9);
      await waitFor(() => expect(saveGameSessionRecord).toHaveBeenCalledTimes(2));
      const [first, second] = savedRecords();
      expect(second.session_id).not.toBe(first.session_id);
      expect(second.version).toBe(1);
    });

    it('keeps the game running when a save fails', async () => {
      saveGameSessionRecord.mockRejectedValue(new Error('volume not mounted'));
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(RECORDED); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await playAndAdvance(result, 0.9);
      await waitFor(() => expect(result.current.currentIndex).toBe(1));
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      expect(saveGameSessionRecord).toHaveBeenCalledTimes(1);
    });
  });

  describe('interaction log', () => {
    afterEach(() => {
      interactionLogger.holdScope(false);
      interactionLogger.clear();
    });

    it('spans the whole game: one log from Start to the end, kept across studies', async () => {
      interactionLogger.record('theme_toggled', { theme: 'dark' }); // before Start: dropped
      const { result } = renderHook(() => useGameSession());

      await act(async () => { result.current.startSession(CONFIG); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      // A study load in the workspace (Load Study / Apply) must not restart it.
      interactionLogger.startStudyScope();
      await playAndAdvance(result, 0.9);
      await waitFor(() => expect(result.current.currentIndex).toBe(1));
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await playAndAdvance(result, 1.1);
      await waitFor(() => expect(result.current.currentIndex).toBe(2));
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await playAndAdvance(result, 0.7);
      await waitFor(() => expect(result.current.phase).toBe('results'));

      const log = interactionLogger.getLog();
      const types = log.map((e) => e.type);
      expect(types[0]).toBe('game_session_started');
      expect(types).not.toContain('theme_toggled');
      expect(types.filter((t) => t === 'game_study_started')).toHaveLength(3);
      expect(types.filter((t) => t === 'game_study_ready')).toHaveLength(3);
      expect(types.filter((t) => t === 'game_study_committed')).toHaveLength(3);
      // The last commit's solution-base answer is async: it may land after the end.
      expect(types.filter((t) => t === 'game_session_finished')).toHaveLength(1);

      const started = log[0].details;
      expect(started).toMatchObject({
        session_name: 'Test session', player: 'tester', timer_seconds: 600, max_actions: 3,
        record_session: false, require_first_guess: false,
      });
      // A study with all a replay needs to load it.
      expect(started.studies).toHaveLength(3);
      expect((started.studies as unknown[])[0]).toEqual({
        study_id: 's1', label: CONFIG.studies[0].label, contingency: 'ctg_s1', contingency_label: 'Contingency s1',
        network_path: CONFIG.studies[0].networkPath, action_file_path: CONFIG.studies[0].actionFilePath,
        layout_path: null, lines_monitoring_path: null,
      });

      // The study's start/ready pair shares a correlation id.
      const s1 = log.find((e) => e.type === 'game_study_started')!;
      const r1 = log.find((e) => e.type === 'game_study_ready')!;
      expect(r1.correlation_id).toBe(s1.correlation_id);
      expect(s1.details).toMatchObject({ study_id: 's1', study_index: 0, contingency: 'ctg_s1' });

      const commits = log.filter((e) => e.type === 'game_study_committed');
      expect(commits[0].details).toMatchObject({
        study_id: 's1', trigger: 'next', chosen_action_ids: ['a'], final_max_rho: 0.9, solved: true,
      });
      expect(log.find((e) => e.type === 'game_session_finished')!.details).toEqual({
        reason: 'completed', n_studies_played: 3, n_studies_total: 3,
      });
    });

    it('links the solution-base answer to its commit', async () => {
      logGameSolution.mockResolvedValue(logResponse({
        novelty: { new_proposition: true, new_levers: ['action:a'], effective: true, bonus_points: 20 },
      }));
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(CONFIG); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      await playAndAdvance(result, 0.9);

      await waitFor(() => expect(
        interactionLogger.getLog().some((e) => e.type === 'game_solution_logged')).toBe(true));
      const log = interactionLogger.getLog();
      const commit = log.find((e) => e.type === 'game_study_committed')!;
      const logged = log.find((e) => e.type === 'game_solution_logged')!;
      expect(logged.correlation_id).toBe(commit.correlation_id);
      expect(logged.details).toEqual({
        study_id: 's1', new_proposition: true, new_levers: ['action:a'], effective: true, bonus_points: 20,
        frequencies: logResponse().frequencies,
      });
    });

    it('records a failed study load, then the finish-early ending', async () => {
      vi.spyOn(gameBridge, 'loadStudy').mockRejectedValue(new Error('backend down'));
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(CONFIG); });

      const failed = interactionLogger.getLog().find((e) => e.type === 'game_study_load_failed')!;
      expect(failed.details).toEqual({ study_id: 's1', error: 'backend down' });

      await act(async () => { result.current.finishEarly(); });
      const last = interactionLogger.getLog().at(-1)!;
      expect(last.type).toBe('game_session_finished');
      expect(last.details).toMatchObject({ reason: 'finished_early', n_studies_played: 0 });
    });

    it('records a quit with where the player was', async () => {
      const { result } = renderHook(() => useGameSession());
      await act(async () => { result.current.startSession(CONFIG); });
      await waitFor(() => expect(result.current.phase).toBe('playing'));
      act(() => { result.current.quit(); });

      const last = interactionLogger.getLog().at(-1)!;
      expect(last.type).toBe('game_session_quit');
      expect(last.details).toEqual({
        phase: 'playing', study_index: 0, n_studies_played: 0, n_studies_total: 3,
      });
    });
  });
});

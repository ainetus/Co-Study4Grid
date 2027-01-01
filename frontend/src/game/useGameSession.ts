// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { interactionLogger } from '../utils/interactionLogger';
import { notifications } from '../utils/notifications';
import { onSessionExpired } from '../utils/playerSession';
import { gameBridge, type GameStudySnapshot } from './gameBridge';
import { buildSessionLog, buildSessionRecordRequest } from './gameLog';
import { buildSolutionLogRequest, toStudyFeedback } from './solutionLog';
import type {
  GamePhase,
  GameSessionConfig,
  GameSessionLog,
  GameSessionStatus,
  GameStudyResult,
  StudySolutionFeedback,
} from './types';

/** How long the in-play novelty banner stays up. */
const NOVELTY_TOAST_MS = 8000;


export interface GameSessionState {
  phase: GamePhase;
  config: GameSessionConfig | null;
  currentIndex: number;
  secondsLeft: number;
  snapshot: GameStudySnapshot;
  results: GameStudyResult[];
  sessionLog: GameSessionLog | null;
  loadError: string | null;
  /**
   * Solution-capitalisation feedback of the most recently committed study,
   * shown as a transient banner while the next study loads/plays. Only set
   * when the proposition is new (a bonus was earned).
   */
  noveltyToast: StudySolutionFeedback | null;
  /**
   * The multi-player server ended the player's seat mid-study and the study
   * was reloaded (timer resumed): `GameSeatNotice` tells the player, until
   * dismissed or the next study starts.
   */
  seatNotice: boolean;

  startSession: (config: GameSessionConfig) => void;
  /** Commit the current study (player clicked "Next") and advance. */
  advance: () => void;
  /**
   * Commit the current study as it stands and END the session there — the
   * remaining studies are skipped and the results screen shows the ones
   * played. The player confirms first (`GameTerminateDialog`).
   */
  terminate: () => void;
  /** Abandon the session and return to the config screen. */
  quit: () => void;
  dismissNoveltyToast: () => void;
  dismissSeatNotice: () => void;
  /** Retry loading the current study after a `loadError` (QW24). */
  retryStudy: () => void;
  /**
   * End the session NOW with whatever studies are already committed and jump
   * to the results screen — so a mid-session backend failure doesn't destroy
   * the completed results (QW24).
   */
  finishEarly: () => void;
}

/** Best (lowest) resulting loading among the player's chosen actions. */
function bestFinalRho(snapshot: GameStudySnapshot): number | null {
  const rhos = snapshot.chosenActions
    .map((a) => a.maxRho)
    .filter((r): r is number => typeof r === 'number');
  return rhos.length ? Math.min(...rhos) : null;
}

export function useGameSession(): GameSessionState {
  const [phase, setPhase] = useState<GamePhase>('config');
  const [config, setConfig] = useState<GameSessionConfig | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [snapshot, setSnapshot] = useState<GameStudySnapshot>(gameBridge.getSnapshot());
  const [results, setResults] = useState<GameStudyResult[]>([]);
  const [startedAt, setStartedAt] = useState<string>('');
  const [endedAt, setEndedAt] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [noveltyToast, setNoveltyToast] = useState<StudySolutionFeedback | null>(null);
  const [seatNotice, setSeatNotice] = useState(false);

  // Refs mirror state for use inside timer callbacks / async loads, where
  // the captured closure would otherwise read stale values.
  const snapshotRef = useRef(snapshot);
  const configRef = useRef(config);
  const indexRef = useRef(currentIndex);
  const studyStartRef = useRef<number>(0);
  // When the study's time is up.
  const deadlineRef = useRef<number>(0);
  const resultsRef = useRef(results);
  const advancingRef = useRef(false);
  const phaseRef = useRef(phase);
  const secondsLeftRef = useRef(secondsLeft);
  // Time left when the server ended the player's seat mid-study: the reload
  // (and a Retry after a failed reload) resumes the timer from there.
  const resumeSecondsRef = useRef<number | undefined>(undefined);
  // Bumped on start/quit so a late log-solution response from a previous
  // session cannot write feedback into the next one.
  const sessionSeqRef = useRef(0);
  // The game's stored session record: its id, the last version sent, the
  // game's start and — once the results screen opened — how it ended.
  const recordIdRef = useRef('');
  const recordVersionRef = useRef(0);
  const startedAtRef = useRef('');
  const endingRef = useRef<{ status: GameSessionStatus; endedAt: string } | null>(null);

  useEffect(() => { snapshotRef.current = snapshot; }, [snapshot]);
  useEffect(() => { configRef.current = config; }, [config]);
  useEffect(() => { indexRef.current = currentIndex; }, [currentIndex]);
  useEffect(() => { resultsRef.current = results; }, [results]);
  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { secondsLeftRef.current = secondsLeft; }, [secondsLeft]);

  // Mirror App's published physical snapshot into local state.
  useEffect(() => gameBridge.subscribe(setSnapshot), []);

  // The session log is DERIVED from (config, results, endedAt) so the async
  // solution feedback of the last study still lands in the export.
  const sessionLog = useMemo(
    () => (phase === 'results' && config && endedAt
      ? buildSessionLog(config, results, startedAt, endedAt)
      : null),
    [phase, config, results, startedAt, endedAt],
  );

  const dismissNoveltyToast = useCallback(() => setNoveltyToast(null), []);
  const dismissSeatNotice = useCallback(() => setSeatNotice(false), []);

  // Auto-dismiss counts down only while the player can actually SEE the
  // banner (phase 'playing') — a multi-second study load must not eat the
  // toast behind the loading overlay.
  useEffect(() => {
    if (!noveltyToast || phase !== 'playing') return;
    const id = window.setTimeout(() => setNoveltyToast(null), NOVELTY_TOAST_MS);
    return () => window.clearTimeout(id);
  }, [noveltyToast, phase]);

  /** Merge the async solution feedback into the committed study's record. */
  const attachFeedback = useCallback((feedback: StudySolutionFeedback) => {
    const next = resultsRef.current.map((r) =>
      r.studyId === feedback.studyId ? { ...r, solutionFeedback: feedback } : r);
    resultsRef.current = next;
    setResults(next);
  }, []);

  /**
   * Store the game's session record as it stands (POST /api/game/session-
   * record) — only when the session is recorded (`config.recordSession`, a
   * Start-screen option, imposed by France 2025): the interaction log of
   * every study played so far, with the session log of the committed ones.
   * A new version at each commit (Next / timeout) and on the results screen
   * — the final one; none before the first study is committed. Fire-and-
   * forget: the store keeps the highest version whatever order the saves
   * land in, and the game never waits on it.
   */
  const saveRecord = useCallback((status: GameSessionStatus, endedAt: string) => {
    const cfg = configRef.current;
    const studies = resultsRef.current;
    if (!cfg?.recordSession || !studies.length) return;
    recordVersionRef.current += 1;
    const payload = buildSessionRecordRequest(
      recordIdRef.current, recordVersionRef.current, status, cfg, studies,
      startedAtRef.current, endedAt, interactionLogger.getLog());
    void Promise.resolve()
      .then(() => api.saveGameSessionRecord(payload))
      .catch(() => {
        // Best-effort (e.g. standalone build without a backend): the next
        // version carries the whole game again.
      });
  }, []);

  // Open the results screen with whatever is already committed. The session log
  // is DERIVED from (config, results, endedAt), so late solution feedback still
  // reaches it; flipping endedAt + phase is all that's needed.
  const finishSession = useCallback((reason: Exclude<GameSessionStatus, 'in_progress'>) => {
    const cfg = configRef.current;
    if (!cfg) return;
    interactionLogger.record('game_session_finished', {
      reason,
      n_studies_played: resultsRef.current.length,
      n_studies_total: cfg.studies.length,
    });
    const ended = new Date().toISOString();
    endingRef.current = { status: reason, endedAt: ended };
    setEndedAt(ended);
    setPhase('results');
    // The results screen holds the game's final version.
    saveRecord(reason, ended);
  }, [saveRecord]);

  // Load a study by index and (re)start its timer — from `resumeSeconds`
  // when the study is reloaded because the server ended the player's seat.
  // Index out of range ends the session.
  const loadStudyAt = useCallback(async (index: number, resumeSeconds?: number) => {
    const cfg = configRef.current;
    if (!cfg) return;
    if (index >= cfg.studies.length) {
      finishSession('completed');
      return;
    }

    const study = cfg.studies[index];
    const startTs = new Date().toISOString();
    const corrId = interactionLogger.record('game_study_started', {
      study_id: study.id,
      study_index: index,
      label: study.label,
      contingency: study.contingencyElementId,
      // Read before the study's network (and its names) is loaded.
      contingency_label: study.contingencyLabel ?? null,
      network_path: study.networkPath,
      reload_reason: resumeSeconds === undefined ? null : 'session_expired',
    });
    setPhase('loading');
    setLoadError(null);
    if (resumeSeconds === undefined) setSeatNotice(false);
    gameBridge.reset();
    setSnapshot(gameBridge.getSnapshot());
    try {
      await gameBridge.loadStudy(study);
      // A reloaded study keeps its start, so its duration stays the player's.
      const readyAt = Date.now();
      if (resumeSeconds === undefined) studyStartRef.current = readyAt;
      deadlineRef.current = readyAt + (resumeSeconds ?? cfg.timerSeconds) * 1000;
      resumeSecondsRef.current = undefined;
      interactionLogger.recordCompletion('game_study_ready', corrId, {
        study_id: study.id, timer_seconds: cfg.timerSeconds,
      }, startTs);
      setSecondsLeft(resumeSeconds ?? cfg.timerSeconds);
      setPhase('playing');
      if (resumeSeconds !== undefined) {
        // The request that met the ended seat left a raw "410" error behind;
        // the reload answered it, and GameSeatNotice explains instead.
        notifications.clearSeverity('error');
        setSeatNotice(true);
      }
    } catch (err) {
      const e = err as { message?: string };
      const message = e.message || 'Failed to load study';
      interactionLogger.recordCompletion('game_study_load_failed', corrId, {
        study_id: study.id, error: message,
      }, startTs);
      setLoadError(message);
      // Stay on the loading screen so the operator can retry / quit.
    }
  }, [finishSession]);

  /**
   * Capitalise the committed study's retained proposition into the shared
   * solution base. Fire-and-forget: the game never blocks (or breaks) on
   * the log — feedback is merged in whenever the response lands.
   */
  const logSolution = useCallback((
    cfg: GameSessionConfig, result: GameStudyResult, commitCorrId: string,
  ) => {
    if (!result.actionsChosen.length) return;
    const study = cfg.studies.find((s) => s.id === result.studyId);
    if (!study || !study.contingencyElementId) return;
    const seq = sessionSeqRef.current;
    const startTs = new Date().toISOString();
    api.logGameSolution(buildSolutionLogRequest(cfg, study, result))
      .then((response) => {
        if (sessionSeqRef.current !== seq) return; // session changed meanwhile
        const feedback = toStudyFeedback(result.studyId, response);
        interactionLogger.recordCompletion('game_solution_logged', commitCorrId, {
          study_id: result.studyId,
          new_proposition: feedback.novelty.newProposition,
          new_levers: feedback.novelty.newLevers,
          effective: feedback.novelty.effective,
          bonus_points: feedback.novelty.bonusPoints,
          // What the results screen shows of the shared base, as it was then.
          frequencies: response.frequencies,
        }, startTs);
        attachFeedback(feedback);
        // Landed once the game had ended: the final version takes it in.
        const ending = endingRef.current;
        if (ending) saveRecord(ending.status, ending.endedAt);
        // Toast only when points were actually earned (a novel-but-
        // ineffective proposition gets no in-play celebration).
        if (feedback.novelty.newProposition && feedback.novelty.bonusPoints > 0) {
          setNoveltyToast(feedback);
        }
      })
      .catch(() => {
        // Logging is best-effort (e.g. standalone build without a backend):
        // the study simply carries no solutionFeedback.
      });
  }, [attachFeedback, saveRecord]);

  // Snapshot the current study into a result, then move on — or, when
  // `endSession` (Terminate), end the session there: the log (config.nStudies
  // vs the studies played) and `game_session_finished { reason: 'terminated' }`
  // are the only trace of the skipped ones.
  const commitAndAdvance = useCallback((timedOut: boolean, endSession = false) => {
    if (advancingRef.current) return; // guard double-fire (timer + click)
    advancingRef.current = true;

    const cfg = configRef.current;
    const idx = indexRef.current;
    if (!cfg) { advancingRef.current = false; return; }
    const study = cfg.studies[idx];
    const snap = snapshotRef.current;
    const finalMaxRho = bestFinalRho(snap);
    // Solved below the monitoring factor the study ran with — where the
    // workspace stops flagging an overload (1.0 when App published none).
    const monitoringFactor = snap.monitoringFactor ?? 1;
    const solved = finalMaxRho != null && finalMaxRho < monitoringFactor;

    const result: GameStudyResult = {
      studyId: study.id,
      label: study.label,
      contingencyElementId: study.contingencyElementId,
      contingencyLabel: study.contingencyLabel,
      startedAt: new Date(studyStartRef.current).toISOString(),
      endedAt: new Date().toISOString(),
      durationMs: Date.now() - studyStartRef.current,
      timedOut,
      timeLimitSeconds: cfg.timerSeconds,
      maxActions: cfg.maxActions,
      actionsChosen: snap.chosenActions.slice(0, cfg.maxActions),
      numActions: Math.min(snap.chosenActions.length, cfg.maxActions),
      baselineMaxRho: snap.baselineMaxRho,
      finalMaxRho,
      solved,
      monitoringFactor,
    };

    // Update resultsRef SYNCHRONOUSLY here, not inside the setResults updater:
    // when this commit ends the session, loadStudyAt(nextIndex) flips to the
    // results phase on the very next synchronous line, and the derived
    // session log reads results state — a ref assigned inside the updater
    // would still be stale and the last study would be dropped from the
    // results screen and the exported session log.
    const next = [...resultsRef.current, result];
    resultsRef.current = next;
    setResults(next);

    const commitCorrId = interactionLogger.record('game_study_committed', {
      study_id: study.id,
      study_index: idx,
      trigger: endSession ? 'terminate' : timedOut ? 'timeout' : 'next',
      duration_ms: result.durationMs,
      chosen_action_ids: result.actionsChosen.map((a) => a.actionId),
      baseline_max_rho: result.baselineMaxRho,
      final_max_rho: result.finalMaxRho,
      solved: result.solved,
    });
    logSolution(cfg, result, commitCorrId);

    if (endSession) {
      // The player ends the session here: no study to load, the rest is skipped.
      finishSession('terminated');
      advancingRef.current = false;
      return;
    }

    const nextIndex = idx + 1;
    // The game so far — every study up to this one — becomes the record's
    // latest version; after the last study the results screen saves it.
    if (nextIndex < cfg.studies.length) saveRecord('in_progress', result.endedAt);
    setCurrentIndex(nextIndex);
    indexRef.current = nextIndex;
    void loadStudyAt(nextIndex).finally(() => {
      advancingRef.current = false;
    });
  }, [finishSession, loadStudyAt, logSolution, saveRecord]);

  // Per-second countdown while playing. Reaching zero auto-commits. Read off
  // the clock, not counted: a page busy drawing, or in the background, skips
  // seconds — and the log, which says when the study was ready, then says the
  // time left at any moment.
  useEffect(() => {
    if (phase !== 'playing') return;
    let timer = 0;
    const waitForNextSecond = () => {
      timer = window.setTimeout(tick, (deadlineRef.current - Date.now()) % 1000 || 1000);
    };
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left > 0) waitForNextSecond();
      else commitAndAdvance(true);
    };
    waitForNextSecond();
    return () => window.clearTimeout(timer);
  }, [phase, currentIndex, commitAndAdvance]);

  const startSession = useCallback((cfg: GameSessionConfig) => {
    // One interaction log per game: it starts here and spans every study
    // (the workspace's own per-study restart is held off), so the results
    // screen can export the whole game.
    interactionLogger.clear();
    interactionLogger.holdScope(true);
    const studies = cfg.studies.map((s) => ({
      study_id: s.id, label: s.label, contingency: s.contingencyElementId,
      contingency_label: s.contingencyLabel ?? null,
      network_path: s.networkPath, action_file_path: s.actionFilePath,
      layout_path: s.layoutPath ?? null, lines_monitoring_path: s.linesMonitoringPath ?? null,
    }));
    interactionLogger.record('game_session_started', {
      session_name: cfg.sessionName,
      player: cfg.player ?? null,
      timer_seconds: cfg.timerSeconds,
      max_actions: cfg.maxActions,
      assistance: !!cfg.assistance,
      require_first_guess: !!cfg.requireFirstGuess,
      record_session: !!cfg.recordSession,
      studies,
    });
    gameBridge.setMaxActions(cfg.maxActions);
    gameBridge.setRequireFirstGuess(!!cfg.requireFirstGuess);
    sessionSeqRef.current += 1;
    recordIdRef.current = crypto.randomUUID();
    recordVersionRef.current = 0;
    endingRef.current = null;
    setConfig(cfg);
    configRef.current = cfg;
    setResults([]);
    resultsRef.current = [];
    setEndedAt(null);
    setNoveltyToast(null);
    setCurrentIndex(0);
    indexRef.current = 0;
    startedAtRef.current = new Date().toISOString();
    setStartedAt(startedAtRef.current);
    advancingRef.current = false;
    void loadStudyAt(0);
  }, [loadStudyAt]);

  const advance = useCallback(() => {
    if (phase !== 'playing') return;
    commitAndAdvance(false);
  }, [phase, commitAndAdvance]);

  const terminate = useCallback(() => {
    if (phase !== 'playing') return;
    commitAndAdvance(false, true);
  }, [phase, commitAndAdvance]);

  const quit = useCallback(() => {
    if (configRef.current) {
      // From the results screen this is its "New session" button.
      interactionLogger.record('game_session_quit', {
        phase,
        study_index: indexRef.current,
        n_studies_played: resultsRef.current.length,
        n_studies_total: configRef.current.studies.length,
      });
    }
    sessionSeqRef.current += 1;
    endingRef.current = null;
    resumeSecondsRef.current = undefined;
    setSeatNotice(false);
    setPhase('config');
    setConfig(null);
    configRef.current = null;
    setResults([]);
    resultsRef.current = [];
    setEndedAt(null);
    setNoveltyToast(null);
    setCurrentIndex(0);
    gameBridge.reset();
  }, [phase]);

  // Retry the current study after a load failure — reuses loadStudyAt's own
  // try/catch, so a transient failure clears loadError and reaches 'playing'.
  const retryStudy = useCallback(() => {
    void loadStudyAt(indexRef.current, resumeSecondsRef.current);
  }, [loadStudyAt]);

  // On a multi-player server the player's seat can end mid-study (idle, a
  // server restart, its process out of memory): the backend no longer holds
  // the study. Reload it, with the time that was left.
  useEffect(() => onSessionExpired(() => {
    if (phaseRef.current !== 'playing') return;
    resumeSecondsRef.current = secondsLeftRef.current;
    void loadStudyAt(indexRef.current, resumeSecondsRef.current);
  }), [loadStudyAt]);

  // Finish the session with whatever is already committed — a study that
  // can't load no longer nukes the completed ones.
  const finishEarly = useCallback(() => finishSession('finished_early'), [finishSession]);

  return {
    phase,
    config,
    currentIndex,
    secondsLeft,
    snapshot,
    results,
    sessionLog,
    loadError,
    noveltyToast,
    seatNotice,
    startSession,
    advance,
    terminate,
    quit,
    dismissNoveltyToast,
    dismissSeatNotice,
    retryStudy,
    finishEarly,
  };
}

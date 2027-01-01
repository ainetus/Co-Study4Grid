// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/**
 * What a replay of an interaction log (`scripts/log_replay`) asks of the
 * app besides the operator's own gestures — the events it sends:
 *
 * - `cs4g:set-view`, to a view that zooms: go where the wheel or the drag
 *   under way leads — made again, it would land up to half a pixel off —,
 *   which then ends by itself; where one left it, when none is;
 * - `cs4g:set-kept`, to the window: the pieces of the view that outlive a
 *   study load (`view_state.kept`, `detached_tabs`), set before the log starts;
 * - `cs4g:start-game`, to the window: play the game of
 *   `game_session_started`, whose log starts after the config screen.
 *
 * docs/features/interaction-logging.md § Replaying a session.
 */
export type ReplayEvent = 'cs4g:set-view' | 'cs4g:set-kept' | 'cs4g:start-game';

/** Answer a replay's `type` events on `target`. Returns what stops it. */
export function onReplay<T>(target: EventTarget, type: ReplayEvent, answer: (detail: T) => void): () => void {
    const listener = (e: Event) => answer((e as CustomEvent<T>).detail);
    target.addEventListener(type, listener);
    return () => target.removeEventListener(type, listener);
}

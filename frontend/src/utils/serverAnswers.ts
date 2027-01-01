// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { extractApiError } from './apiError';
import { interactionLogger } from './interactionLogger';

/**
 * What the server answered, and when — the arrivals of the interaction log.
 *
 * The screen changes with each answer as much as with each gesture: a
 * diagram lands, a card joins the feed, a table fills. The gestures say what
 * was asked for, not when it showed, nor that it failed. `api.ts` wraps its
 * calls with `withLoggedAnswers`: each answer is a `server_answered` event
 * (docs/features/interaction-logging.md § Arrivals), so a replay shows it at
 * the same step of the session.
 */

/** A request sent: its kind, and its rank among those of its kind in this log. */
interface Asked {
    request: string;
    n: number;
    scope: number;
    startedAt: string;
}

let countedScope = -1;
const counts = new Map<string, number>();
const latest = new Map<string, Asked>();

const ask = (request: string): Asked => {
    if (countedScope !== interactionLogger.scope) {
        countedScope = interactionLogger.scope;
        counts.clear();
        latest.clear();
    }
    const n = (counts.get(request) ?? 0) + 1;
    counts.set(request, n);
    const asked = { request, n, scope: interactionLogger.scope, startedAt: new Date().toISOString() };
    latest.set(request, asked);
    return asked;
};

/** What an answer adds to its request: a part of a stream, how it failed, the title it shows. */
interface AnswerDetails {
    ok: boolean;
    part?: string;
    action_id?: string;
    status?: number | null;
    code?: string;
    detail?: string;
    title?: string;
}

const note = (asked: Asked, answer: AnswerDetails): void => {
    // Asked for before the log restarted: another study's answer.
    if (asked.scope !== interactionLogger.scope) return;
    interactionLogger.recordCompletion(
        'server_answered', crypto.randomUUID(), { request: asked.request, n: asked.n, ...answer }, asked.startedAt);
};

const DETAIL_MAX = 500;

/** A failure as the app may show it: its status (null: no answer at all), its code, its message. */
export const failureOf = (err: unknown): AnswerDetails => {
    const { status, code, message } = extractApiError(err);
    return { ok: false, status: status ?? null, ...(code ? { code } : {}), detail: message.slice(0, DETAIL_MAX) };
};

/** The app gave the request up (Cancel, another contingency): nothing came back. */
const isGivenUp = (err: { name?: string; code?: string } | null | undefined): boolean =>
    err?.name === 'AbortError' || err?.code === 'ERR_CANCELED';

async function loggedCall<R>(request: string, streamed: boolean, call: () => Promise<R>): Promise<R> {
    const asked = ask(request);
    try {
        const answer = await call();
        if (!streamed) note(asked, { ok: true });
        return answer;
    } catch (err) {
        if (!isGivenUp(err as { name?: string; code?: string })) note(asked, failureOf(err));
        throw err;
    }
}

/**
 * `calls`, with the answers to `requests` logged under the names given there
 * (the endpoint, `/api/` left out). A request of `streams` answers in several
 * parts: whoever reads it logs each with `recordStreamPart`.
 */
export function withLoggedAnswers<T extends object>(
    calls: T, requests: { readonly [K in keyof T]?: string }, streams: ReadonlySet<string> = new Set(),
): T {
    const logged = { ...calls };
    for (const name of Object.keys(requests) as (keyof T)[]) {
        const request = requests[name] as string;
        const call = calls[name] as unknown as (...args: unknown[]) => Promise<unknown>;
        logged[name] = ((...args: unknown[]) =>
            loggedCall(request, streams.has(request), () => call(...args))) as unknown as T[keyof T];
    }
    return logged;
}

/** One part of the stream under way — the latest `request` sent — reached the screen. */
export function recordStreamPart(request: string, part: string, actionId?: string): void {
    const asked = latest.get(request) ?? ask(request);
    note(asked, { ok: true, part, ...(actionId !== undefined ? { action_id: actionId } : {}) });
}

/**
 * An answer the reader sorts out itself, logged once it is shown: the
 * Context map, polled while the study loads; the page of the hierarchical
 * overflow viewer, which the browser asks for.
 */
export function recordAnswerShown(request: string, answer: AnswerDetails = { ok: true }): void {
    note(ask(request), answer);
}

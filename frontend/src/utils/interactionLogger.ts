// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type { InteractionType, InteractionLogEntry, ScreenGesture } from '../types';

/** An entry's details — and any JSON object inside them. */
type Details = InteractionLogEntry['details'];

/** Joins the names of a multi-element value (`A+B` contingency) in the log. */
const NAME_JOINER = ' + ';

/**
 * The name each element reads by in the log: its display name, made unique.
 * The backend gives every branch its own (`branch_names`); a name the map
 * still holds twice — an element of another kind reading like a branch —
 * takes a 1-based index in id order (`X 1` / `X 2`), so every logged name
 * maps back to one id.
 */
export function uniqueLogNames(displayNames: Record<string, string>): Map<string, string> {
    const idsByName = new Map<string, string[]>();
    for (const [id, name] of Object.entries(displayNames)) {
        if (!name || name === id) continue;
        const ids = idsByName.get(name);
        if (ids) ids.push(id); else idsByName.set(name, [id]);
    }
    const logNames = new Map<string, string>();
    for (const [name, ids] of idsByName) {
        if (ids.length === 1) { logNames.set(ids[0], name); continue; }
        ids.sort().forEach((id, i) => logNames.set(id, `${name} ${i + 1}`));
    }
    return logNames;
}

const isPlainObject = (v: unknown): v is Details =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
    && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/**
 * `value` with every element id it holds — a string, an array item, an
 * object key or value, each part of an `A+B` contingency — replaced by its
 * log name; `ids` collects name → id for the way back.
 */
function nameElements(value: unknown, logNames: Map<string, string>, ids: Record<string, string>): unknown {
    if (typeof value === 'string') {
        const name = logNames.get(value);
        if (name) { ids[name] = value; return name; }
        if (value.includes('+')) {
            const parts = value.split('+');
            if (parts.length > 1 && parts.every(p => logNames.has(p))) {
                return parts.map(p => nameElements(p, logNames, ids)).join(NAME_JOINER);
            }
        }
        return value;
    }
    if (Array.isArray(value)) return value.map(v => nameElements(v, logNames, ids));
    if (isPlainObject(value)) {
        const out: Details = {};
        for (const [k, v] of Object.entries(value)) {
            out[nameElements(k, logNames, ids) as string] = nameElements(v, logNames, ids);
        }
        return out;
    }
    return value;
}

/** The inverse of nameElements, through an entry's `ids`. */
function restoreIds(value: unknown, ids: Record<string, string>): unknown {
    if (typeof value === 'string') {
        if (value in ids) return ids[value];
        if (value.includes('+')) {
            const parts = value.split('+').map(p => p.trim());
            if (parts.length > 1 && parts.some(p => p in ids)) return parts.map(p => ids[p] ?? p).join('+');
        }
        return value;
    }
    if (Array.isArray(value)) return value.map(v => restoreIds(v, ids));
    if (isPlainObject(value)) {
        const out: Details = {};
        for (const [k, v] of Object.entries(value)) out[restoreIds(k, ids) as string] = restoreIds(v, ids);
        return out;
    }
    return value;
}

/** The entry with its elements read by id again — what a replay feeds the app / backend. */
export function withElementIds(entry: InteractionLogEntry): InteractionLogEntry {
    if (!entry.ids) return entry;
    const { ids, ...rest } = entry;
    return { ...rest, details: restoreIds(entry.details, ids) as Details };
}

/** A whole log, elements by id (logs from before the names pass through unchanged). */
export function toReplayLog(log: InteractionLogEntry[]): InteractionLogEntry[] {
    return log.map(withElementIds);
}

/** How long a gesture under way — typing, a scroll, a window moved — rests before it is logged. */
const SETTLE_MS = 400;

/** What the field of `gesture` read until then, seen `ms` later: a text every 0.1 s at most. */
const typedBefore = ({ value = '', typed = [] }: ScreenGesture, ms: number): [number, string][] => {
    const texts = typed.map(([before, text]): [number, string] => [before + ms, text]);
    const last = texts.at(-1);
    if (!last || last[0] - ms >= 100) texts.push([ms, value]);
    return texts;
};

/** An entry still being made: a gesture under way. */
interface Unsettled {
    type: InteractionType;
    details: Details;
    /** When it last changed: the entry's timestamp. */
    at: string;
    gesture: ScreenGesture | null;
    timer: ReturnType<typeof setTimeout>;
}

class InteractionLogger {
    private log: InteractionLogEntry[] = [];
    private seq = 0;
    private scopeHeld = false;
    private scopeCount = 0;
    private logNames = new Map<string, string>();
    private unsettled = new Map<string, Unsettled>();
    /** The gesture on screen the page is reacting to, `null` between two. */
    private gesture: ScreenGesture | null = null;
    /** Those an entry came from. */
    private loggedGestures = new WeakSet<ScreenGesture>();
    /** Told each entry of something that has just happened (`utils/drawTimes.ts`). */
    onEntry: ((entry: InteractionLogEntry) => void) | null = null;

    /**
     * The loaded study's element display names (id → name — the name map
     * of /api/branches + /api/voltage-levels): from then on the log reads
     * the elements by name, each entry keeping their ids in `ids`.
     */
    setElementNames(displayNames: Record<string, string>): void {
        this.logNames = uniqueLogNames(displayNames);
    }

    /** The details, elements named; their ids land in the entry's `ids`. */
    private entryDetails(details: Details): Pick<InteractionLogEntry, 'details' | 'ids'> {
        if (this.logNames.size === 0) return { details };
        const ids: Record<string, string> = {};
        const named = nameElements(details, this.logNames, ids) as Details;
        return Object.keys(ids).length ? { details: named, ids } : { details };
    }

    private append(
        type: InteractionType, details: Details, correlationId: string,
        { gesture, ...rest }: { gesture?: ScreenGesture | null; timestamp?: string; duration_ms?: number } = {},
    ): void {
        if (gesture) this.loggedGestures.add(gesture);
        const entry: InteractionLogEntry = {
            seq: this.seq++,
            timestamp: new Date().toISOString(),
            type,
            ...this.entryDetails(details),
            correlation_id: correlationId,
            ...rest,
            ...(gesture ? { gesture } : {}),
        };
        this.log.push(entry);
        if (!rest.timestamp) this.onEntry?.(entry);
    }

    /**
     * Record a user interaction event.
     * Returns a correlation_id that can be passed to recordCompletion()
     * for async start/complete pairs.
     */
    record(
        type: InteractionType,
        details: Record<string, unknown> = {},
        correlationId?: string,
    ): string {
        const id = correlationId ?? crypto.randomUUID();
        this.flushSettled();
        this.append(type, details, id, { gesture: this.gesture });
        return id;
    }

    /**
     * Record a gesture that has no end of its own — typing, a scroll, a
     * window being moved — once it rests: `delayMs` after its last change,
     * or right before the next event, so the log keeps the order things
     * happened in. Each change of the same `key` replaces the one waiting;
     * the entry carries the time of the last one.
     */
    recordSettled(
        type: InteractionType,
        details: Record<string, unknown>,
        key: string = type,
        delayMs: number = SETTLE_MS,
    ): void {
        const { gesture } = this;
        const before = this.unsettled.get(key);
        if (gesture?.kind === 'input' && before?.gesture?.value !== undefined) {
            gesture.typed = typedBefore(before.gesture, Date.now() - Date.parse(before.at));
        }
        this.dropSettled(key);
        if (gesture) this.loggedGestures.add(gesture);
        const timer = setTimeout(() => this.flushSettled(key), delayMs);
        this.unsettled.set(key, { type, details, at: new Date().toISOString(), gesture, timer });
    }

    /** Forget a gesture under way: it came back to where it was. */
    dropSettled(key: string): void {
        const waiting = this.unsettled.get(key);
        if (!waiting) return;
        clearTimeout(waiting.timer);
        this.unsettled.delete(key);
    }

    /** Log the gestures under way now — all, or the one of `key` with those before it. */
    private flushSettled(key?: string): void {
        if (this.unsettled.size === 0) return;
        const last = key === undefined ? null : this.unsettled.get(key)?.at;
        if (last === undefined) return;
        // In the order they last changed; Map order breaks a tie.
        const due = [...this.unsettled]
            .filter(([, waiting]) => last === null || waiting.at <= last)
            .sort(([, a], [, b]) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
        for (const [dueKey, { type, details, at, gesture }] of due) {
            this.dropSettled(dueKey);
            this.append(type, details, crypto.randomUUID(), { gesture, timestamp: at });
        }
    }

    /**
     * Record the completion of an async operation, linking it to its
     * start event via correlation_id and computing duration_ms.
     */
    recordCompletion(
        type: InteractionType,
        correlationId: string,
        details: Record<string, unknown>,
        startTimestamp: string,
    ): void {
        this.flushSettled();
        this.append(type, details, correlationId, { duration_ms: Date.now() - new Date(startTimestamp).getTime() });
    }

    /** The gesture the page is about to react to (`utils/screenLog.ts`): the entries recorded meanwhile carry it. */
    setGesture(gesture: ScreenGesture | null): void {
        this.gesture = gesture;
    }

    get gestureUnderWay(): ScreenGesture | null {
        return this.gesture;
    }

    /** Whether an entry came from `gesture`. */
    hasLogged(gesture: ScreenGesture): boolean {
        return this.loggedGestures.has(gesture);
    }

    /** Return a shallow copy of the log (safe to serialize). */
    getLog(): InteractionLogEntry[] {
        this.flushSettled();
        return [...this.log];
    }

    /** Clear all entries — the gestures under way too — and reset the sequence counter. */
    clear(): void {
        for (const key of [...this.unsettled.keys()]) this.dropSettled(key);
        this.log = [];
        this.seq = 0;
        this.scopeCount++;
    }

    /** Which log this is: another number once it restarted (`clear`, `startReload`). */
    get scope(): number {
        return this.scopeCount;
    }

    /**
     * A new study is being loaded: the log restarts, so a saved session
     * carries the events of its own study only. No-op while the scope is
     * held — Game Mode keeps one log across every study of a game.
     */
    startStudyScope(): void {
        if (!this.scopeHeld) this.clear();
    }

    /** Keep (true) or stop keeping (false) the log across study loads. */
    holdScope(held: boolean): void {
        this.scopeHeld = held;
    }

    /**
     * Load Session: the app starts over on a saved session, the ranks of its
     * requests too (`serverAnswers.ts`). Returns where the reload's own
     * entries start, for `restore`.
     */
    startReload(): number {
        this.flushSettled();
        if (!this.scopeHeld) this.scopeCount++;
        return this.log.length;
    }

    /**
     * Load Session: the saved session's log becomes the log again, so its
     * history goes on (and a new save holds all of it). The entries recorded
     * from `since` on — the reload's own — follow it, renumbered. No-op while
     * the scope is held.
     */
    restore(saved: InteractionLogEntry[], since: number): void {
        if (this.scopeHeld) return;
        this.flushSettled();
        const reload = this.log.slice(since);
        this.log = [...saved];
        this.seq = saved.reduce((next, e) => Math.max(next, e.seq + 1), 0);
        // The entries themselves: when they were drawn may still come (`onEntry`).
        for (const e of reload) {
            e.seq = this.seq++;
            this.log.push(e);
        }
    }
}

export const interactionLogger = new InteractionLogger();

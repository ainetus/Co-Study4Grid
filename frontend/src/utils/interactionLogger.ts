// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import type { InteractionType, InteractionLogEntry } from '../types';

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

class InteractionLogger {
    private log: InteractionLogEntry[] = [];
    private seq = 0;
    private scopeHeld = false;
    private logNames = new Map<string, string>();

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
        this.log.push({
            seq: this.seq++,
            timestamp: new Date().toISOString(),
            type,
            ...this.entryDetails(details),
            correlation_id: id,
        });
        return id;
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
        this.log.push({
            seq: this.seq++,
            timestamp: new Date().toISOString(),
            type,
            ...this.entryDetails(details),
            correlation_id: correlationId,
            duration_ms: Date.now() - new Date(startTimestamp).getTime(),
        });
    }

    /** Return a shallow copy of the log (safe to serialize). */
    getLog(): InteractionLogEntry[] {
        return [...this.log];
    }

    /** Clear all entries and reset the sequence counter. */
    clear(): void {
        this.log = [];
        this.seq = 0;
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
     * Load Session: the saved session's log becomes the log again, so its
     * history goes on (and a new save holds all of it). The entries recorded
     * from `since` on — the reload's own — follow it, renumbered. No-op while
     * the scope is held.
     */
    restore(saved: InteractionLogEntry[], since: number): void {
        if (this.scopeHeld) return;
        const reload = this.log.slice(since);
        this.log = [...saved];
        this.seq = saved.reduce((next, e) => Math.max(next, e.seq + 1), 0);
        for (const e of reload) this.log.push({ ...e, seq: this.seq++ });
    }
}

export const interactionLogger = new InteractionLogger();

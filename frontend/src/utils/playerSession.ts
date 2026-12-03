// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/**
 * A player's seat on a multi-player deployment (`VITE_MULTI_SESSION=1`, the
 * HuggingFace Space). The backend gateway (`expert_backend/gateway`) gives
 * every session id its own backend process, and `api.ts` sends every request
 * under `/s/<id>/`.
 *
 * The id is new at every page load, never stored: a duplicated tab (which
 * copies `sessionStorage`) must not share its seat, and a reload starts the
 * game over anyway. While the page lives, a heartbeat keeps the seat; the
 * seat is released when the page goes away for good. A tab left in the
 * background for more than `HIDDEN_GRACE_MS` stops its heartbeats, so the
 * gateway can hand its seat to someone else.
 *
 * A seat can still end under a player (idle, server restart, its process
 * out of memory): the gateway then answers `410 SESSION_EXPIRED`, and a
 * heartbeat says `seated: false`. Either one calls `signalSessionExpired`,
 * and Game Mode reloads the study (`onSessionExpired`, in `useGameSession`).
 */

export const HEARTBEAT_MS = 60_000;
export const HIDDEN_GRACE_MS = 15 * 60_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type ExpiryListener = () => void;
const expiryListeners = new Set<ExpiryListener>();
let expirySignalled = false;

/** Be told when this tab's seat ends; returns the unsubscribe function. */
export function onSessionExpired(listener: ExpiryListener): () => void {
    expiryListeners.add(listener);
    return () => { expiryListeners.delete(listener); };
}

/** The seat ended: tell the listeners, once until the next study load. */
export function signalSessionExpired(): void {
    if (expirySignalled) return;
    expirySignalled = true;
    expiryListeners.forEach((listener) => listener());
}

/** A study load succeeded: the tab has a seat again (re-arms the signal). */
export function noteSessionSeated(): void {
    expirySignalled = false;
}

/** A random v4 UUID — the gateway accepts nothing else as a session id. */
export function newSessionId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isSessionId(id: string): boolean {
    return UUID_RE.test(id);
}

/**
 * Heartbeat every `HEARTBEAT_MS` to `<sessionBase>/gw/heartbeat` (and at
 * once when the tab comes back into view), and a release beacon on
 * `pagehide` (not when the page only goes to the back/forward cache). A
 * heartbeat that finds the seat gone after it had one signals the expiry.
 * Returns the function that stops both.
 */
export function startSessionKeepAlive(sessionBase: string, win: Window = window): () => void {
    const doc = win.document;
    let hiddenSince: number | null = doc.visibilityState === 'hidden' ? Date.now() : null;
    let seated = false;

    const beat = () => {
        if (hiddenSince !== null && Date.now() - hiddenSince > HIDDEN_GRACE_MS) return;
        win.fetch(`${sessionBase}/gw/heartbeat`, { method: 'POST', keepalive: true })
            .then((res) => (res.ok ? res.json() : null))
            .then((body: { seated?: boolean } | null) => {
                if (body?.seated) {
                    seated = true;
                } else if (body?.seated === false && seated) {
                    seated = false;
                    signalSessionExpired();
                }
            })
            .catch(() => undefined);
    };
    const onVisibility = () => {
        if (doc.visibilityState === 'hidden') {
            hiddenSince = hiddenSince ?? Date.now();
        } else {
            hiddenSince = null;
            beat();
        }
    };
    const onPageHide = (event: PageTransitionEvent) => {
        if (event.persisted) return;
        win.navigator.sendBeacon?.(`${sessionBase}/gw/release`);
    };

    const timer = win.setInterval(beat, HEARTBEAT_MS);
    doc.addEventListener('visibilitychange', onVisibility);
    win.addEventListener('pagehide', onPageHide);
    return () => {
        win.clearInterval(timer);
        doc.removeEventListener('visibilitychange', onVisibility);
        win.removeEventListener('pagehide', onPageHide);
    };
}

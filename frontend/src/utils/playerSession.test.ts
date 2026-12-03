// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    HEARTBEAT_MS, HIDDEN_GRACE_MS, isSessionId, newSessionId, noteSessionSeated, onSessionExpired,
    signalSessionExpired, startSessionKeepAlive,
} from './playerSession';

describe('newSessionId', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('is a v4 UUID the gateway accepts, new every time', () => {
        const a = newSessionId();
        expect(isSessionId(a)).toBe(true);
        expect(newSessionId()).not.toBe(a);
    });

    it('falls back to getRandomValues where randomUUID is missing', () => {
        vi.stubGlobal('crypto', { getRandomValues: (b: Uint8Array) => b.fill(0xab) });
        const id = newSessionId();
        expect(isSessionId(id)).toBe(true);
        expect(id[14]).toBe('4');
        expect(id).toBe('abababab-abab-4bab-abab-abababababab');
    });

    it('rejects anything but a lowercase UUID', () => {
        expect(isSessionId('../../etc')).toBe(false);
        expect(isSessionId('ABABABAB-ABAB-4BAB-ABAB-ABABABABABAB')).toBe(false);
    });
});

describe('the expiry signal', () => {
    afterEach(() => noteSessionSeated());

    it('fires once until a study load seats the tab again', () => {
        const listener = vi.fn();
        const stop = onSessionExpired(listener);
        signalSessionExpired();
        signalSessionExpired();
        expect(listener).toHaveBeenCalledTimes(1);
        noteSessionSeated();
        signalSessionExpired();
        expect(listener).toHaveBeenCalledTimes(2);
        stop();
        noteSessionSeated();
        signalSessionExpired();
        expect(listener).toHaveBeenCalledTimes(2);
    });
});

describe('API_BASE_URL', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
    });

    it('stays the plain server URL outside a multi-player build', async () => {
        vi.resetModules();
        const { API_BASE_URL, MULTI_SESSION } = await import('../api');
        expect(MULTI_SESSION).toBe(false);
        expect(API_BASE_URL).toBe('http://127.0.0.1:8000');
    });

    it('puts every request under /s/<session id>/ in a multi-player build', async () => {
        vi.stubEnv('VITE_MULTI_SESSION', '1');
        vi.stubEnv('VITE_API_BASE_URL', '');
        vi.resetModules();
        const { API_BASE_URL, MULTI_SESSION } = await import('../api');
        expect(MULTI_SESSION).toBe(true);
        const match = /^\/s\/(.+)$/.exec(API_BASE_URL);
        expect(match && isSessionId(match[1])).toBe(true);
    });
});

describe('startSessionKeepAlive', () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    let beacon: ReturnType<typeof vi.fn>;
    let visibility: DocumentVisibilityState;

    beforeEach(() => {
        vi.useFakeTimers();
        fetchMock = vi.fn().mockResolvedValue(new Response('{}'));
        beacon = vi.fn().mockReturnValue(true);
        vi.stubGlobal('fetch', fetchMock);
        Object.defineProperty(window.navigator, 'sendBeacon', { configurable: true, value: beacon });
        visibility = 'visible';
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        noteSessionSeated();
    });

    const seatedReply = (seated: boolean) => new Response(JSON.stringify({ seated }));

    it('signals the expiry when a heartbeat finds the seat gone', async () => {
        const listener = vi.fn();
        const unsubscribe = onSessionExpired(listener);
        fetchMock.mockResolvedValueOnce(seatedReply(false))  // before any study: no seat yet
            .mockResolvedValueOnce(seatedReply(true))
            .mockResolvedValueOnce(seatedReply(false));
        const stop = startSessionKeepAlive('/s/abc');
        await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
        expect(listener).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
        await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
        stop();
        unsubscribe();
    });

    it('ignores a heartbeat that fails or answers an error', async () => {
        const listener = vi.fn();
        const unsubscribe = onSessionExpired(listener);
        fetchMock.mockResolvedValueOnce(seatedReply(true))
            .mockResolvedValueOnce(new Response('busy', { status: 503 }))
            .mockRejectedValueOnce(new Error('offline'));
        const stop = startSessionKeepAlive('/s/abc');
        await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 3);
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(listener).not.toHaveBeenCalled();
        stop();
        unsubscribe();
    });

    it('does not break where the browser has no sendBeacon', () => {
        Object.defineProperty(window.navigator, 'sendBeacon', { configurable: true, value: undefined });
        const stop = startSessionKeepAlive('/s/abc');
        expect(() => pagehide(false)).not.toThrow();
        stop();
    });

    it('checks the seat at once when the tab comes back into view', async () => {
        const stop = startSessionKeepAlive('/s/abc');
        visibility = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        expect(fetchMock).not.toHaveBeenCalled();
        visibility = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        expect(fetchMock).toHaveBeenCalledTimes(1);
        stop();
    });

    const pagehide = (persisted: boolean) =>
        window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));

    it('sends a heartbeat every minute', () => {
        const stop = startSessionKeepAlive('/s/abc');
        vi.advanceTimersByTime(HEARTBEAT_MS * 3);
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(fetchMock).toHaveBeenCalledWith('/s/abc/gw/heartbeat', { method: 'POST', keepalive: true });
        stop();
        vi.advanceTimersByTime(HEARTBEAT_MS * 3);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('releases the seat when the page goes away, not when it is only cached', () => {
        const stop = startSessionKeepAlive('/s/abc');
        pagehide(true);
        expect(beacon).not.toHaveBeenCalled();
        pagehide(false);
        expect(beacon).toHaveBeenCalledWith('/s/abc/gw/release');
        stop();
    });

    it('stops the heartbeat of a tab left in the background', () => {
        const stop = startSessionKeepAlive('/s/abc');
        visibility = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        vi.advanceTimersByTime(HIDDEN_GRACE_MS);
        const sent = fetchMock.mock.calls.length;
        expect(sent).toBe(HIDDEN_GRACE_MS / HEARTBEAT_MS);
        vi.advanceTimersByTime(HEARTBEAT_MS * 5);
        expect(fetchMock.mock.calls.length).toBe(sent);
        visibility = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        expect(fetchMock.mock.calls.length).toBe(sent + 1);
        vi.advanceTimersByTime(HEARTBEAT_MS);
        expect(fetchMock.mock.calls.length).toBe(sent + 2);
        stop();
    });
});

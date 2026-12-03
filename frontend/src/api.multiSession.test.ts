// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

/**
 * `api.ts` in a multi-player build (`VITE_MULTI_SESSION=1`): the seats call,
 * and the `410` that tells a tab its seat ended — from an axios request or
 * from one of the three `fetch` calls — re-armed by the next study load.
 * The module is re-imported per test with the build flag stubbed; axios is
 * answered by a stub adapter, `fetch` by a stub global.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios';

async function loadApi(multiSession = true) {
    vi.stubEnv('VITE_MULTI_SESSION', multiSession ? '1' : '');
    vi.stubEnv('VITE_API_BASE_URL', '');
    vi.resetModules();
    const axios = (await import('axios')).default;
    const apiModule = await import('./api');
    const session = await import('./utils/playerSession');
    return { axios, ...apiModule, session };
}

/** An adapter answering every request with `status` — a custom adapter rejects an error status itself. */
function answer(status: number, data: unknown, seen: InternalAxiosRequestConfig[] = []): AxiosAdapter {
    return async (config) => {
        seen.push(config);
        const response: AxiosResponse = { data, status, statusText: '', headers: {}, config };
        if (status >= 400) {
            throw Object.assign(new Error(`Request failed with status code ${status}`), {
                config, response, isAxiosError: true,
            });
        }
        return response;
    };
}

const CONFIG = {
    network_path: 'data/fr/network.xiidm', action_file_path: 'data/fr/actions.json',
    min_line_reconnections: 2, min_close_coupling: 3, min_open_coupling: 2, min_line_disconnections: 3,
    n_prioritized_actions: 10, monitoring_factor: 0.95, pre_existing_overload_threshold: 0.02,
    ignore_reconnections: false, pypowsybl_fast_mode: true,
};

describe('api.ts in a multi-player build', () => {
    let restoreAdapter: (() => void) | null = null;

    afterEach(() => {
        restoreAdapter?.();
        restoreAdapter = null;
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    async function withAdapter(adapter: AxiosAdapter) {
        const loaded = await loadApi();
        const previous = loaded.axios.defaults.adapter;
        loaded.axios.defaults.adapter = adapter;
        restoreAdapter = () => { loaded.axios.defaults.adapter = previous; };
        return loaded;
    }

    it('asks the gateway for the seats of a grid, under the session prefix', async () => {
        const seen: InternalAxiosRequestConfig[] = [];
        const { api, session } = await withAdapter(answer(200, { players: 1, seats_left: 3, seated: false }, seen));
        expect(await api.getSeats('data/fr/network.xiidm')).toEqual({ players: 1, seats_left: 3, seated: false });
        const match = /^\/s\/(.+)\/gw\/seats$/.exec(seen[0].url ?? '');
        expect(match && session.isSessionId(match[1])).toBe(true);
        expect(seen[0].params).toEqual({ network_path: 'data/fr/network.xiidm' });
    });

    it('signals an ended seat on a 410, once until the next study load seats the tab again', async () => {
        let adapter = answer(410, { code: 'SESSION_EXPIRED' });
        const { api, session } = await withAdapter((config) => adapter(config));
        const ended = vi.fn();
        session.onSessionExpired(ended);

        await expect(api.getBranches()).rejects.toThrow('410');
        await expect(api.getVoltageLevels()).rejects.toThrow('410');
        expect(ended).toHaveBeenCalledTimes(1);

        adapter = answer(200, { status: 'success' });
        await api.updateConfig(CONFIG);
        adapter = answer(410, { code: 'SESSION_EXPIRED' });
        await expect(api.getBranches()).rejects.toThrow('410');
        expect(ended).toHaveBeenCalledTimes(2);
    });

    it('leaves other errors alone', async () => {
        const { api, session } = await withAdapter(answer(409, { code: 'STUDY_BUSY' }));
        const ended = vi.fn();
        session.onSessionExpired(ended);
        await expect(api.getBranches()).rejects.toThrow('409');
        expect(ended).not.toHaveBeenCalled();
    });

    it('hears the 410 from the fetch-based calls too', async () => {
        const { api, session } = await loadApi();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('gone', { status: 410 })));
        const ended = vi.fn();
        session.onSessionExpired(ended);

        await expect(api.getNetworkDiagram()).rejects.toThrow('410');
        expect(ended).toHaveBeenCalledTimes(1);
        session.noteSessionSeated();
        await expect(api.runAnalysisStep2Stream({
            selected_overloads: [], all_overloads: [], monitor_deselected: false,
        })).rejects.toThrow();
        expect(ended).toHaveBeenCalledTimes(2);
        session.noteSessionSeated();
        await expect(api.simulateAndVariantDiagramStream({
            action_id: 'a', disconnected_elements: ['L1'],
        })).rejects.toThrow();
        expect(ended).toHaveBeenCalledTimes(3);
    });
});

describe('api.ts in a single-player build', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    it('has no seats to ask about and never signals an ended seat', async () => {
        const { api, session, axios } = await loadApi(false);
        const get = vi.spyOn(axios, 'get');
        expect(await api.getSeats('data/fr/network.xiidm')).toBeNull();
        expect(get).not.toHaveBeenCalled();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('gone', { status: 410 })));
        const ended = vi.fn();
        session.onSessionExpired(ended);
        await expect(api.getNetworkDiagram()).rejects.toThrow('410');
        expect(ended).not.toHaveBeenCalled();
    });
});

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study. 

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useSettings } from './useSettings';
import { tablesBesideApp } from '../utils/screens';
import { interactionLogger } from '../utils/interactionLogger';
import { api } from '../api';
import type { UserConfig } from '../api';

// Mock the api module
vi.mock('../api', () => ({
    api: {
        pickPath: vi.fn(),
        getUserConfig: vi.fn().mockResolvedValue({}),
        getConfigFilePath: vi.fn().mockResolvedValue(''),
        saveUserConfig: vi.fn().mockResolvedValue({}),
        setConfigFilePath: vi.fn().mockResolvedValue({ config_file_path: '', config: {} }),
    },
}));

describe('useSettings — interaction logging', () => {
    beforeEach(() => {
        interactionLogger.clear();
        vi.clearAllMocks();
    });

    it('logs settings_opened with tab when handleOpenSettings is called', () => {
        const { result } = renderHook(() => useSettings());

        act(() => {
            result.current.handleOpenSettings('recommender');
        });

        const log = interactionLogger.getLog();
        expect(log).toHaveLength(1);
        expect(log[0].type).toBe('settings_opened');
        expect(log[0].details).toEqual({ tab: 'recommender' });
    });

    it('logs settings_opened with default tab "paths"', () => {
        const { result } = renderHook(() => useSettings());

        act(() => {
            result.current.handleOpenSettings();
        });

        const log = interactionLogger.getLog();
        expect(log[0].details).toEqual({ tab: 'paths' });
    });

    it('logs settings_cancelled when handleCloseSettings is called', () => {
        const { result } = renderHook(() => useSettings());

        // Open first to set backup
        act(() => { result.current.handleOpenSettings(); });
        interactionLogger.clear();

        act(() => { result.current.handleCloseSettings(); });

        const log = interactionLogger.getLog();
        expect(log).toHaveLength(1);
        expect(log[0].type).toBe('settings_cancelled');
    });

    it('logs path_picked when pickSettingsPath succeeds', async () => {
        const { api } = await import('../api');
        (api.pickPath as ReturnType<typeof vi.fn>).mockResolvedValue('/data/network.xiidm');

        const { result } = renderHook(() => useSettings());
        const setter = vi.fn();

        await act(async () => {
            await result.current.pickSettingsPath('file', setter);
        });

        const log = interactionLogger.getLog();
        expect(log).toHaveLength(1);
        expect(log[0].type).toBe('path_picked');
        expect(log[0].details).toEqual({ type: 'file', path: '/data/network.xiidm' });
        expect(setter).toHaveBeenCalledWith('/data/network.xiidm');
    });

    it('does not log path_picked when pickSettingsPath returns empty', async () => {
        const { api } = await import('../api');
        (api.pickPath as ReturnType<typeof vi.fn>).mockResolvedValue('');

        const { result } = renderHook(() => useSettings());

        await act(async () => {
            await result.current.pickSettingsPath('dir', vi.fn());
        });

        expect(interactionLogger.getLog()).toHaveLength(0);
    });

    it('does not log path_picked when pickSettingsPath throws', async () => {
        const { api } = await import('../api');
        (api.pickPath as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('No picker'));

        const { result } = renderHook(() => useSettings());

        await act(async () => {
            await result.current.pickSettingsPath('file', vi.fn());
        });

        expect(interactionLogger.getLog()).toHaveLength(0);
    });

    it('logs settings_opened for each tab type', () => {
        const { result } = renderHook(() => useSettings());

        const tabs = ['paths', 'recommender', 'configurations'] as const;
        for (const tab of tabs) {
            act(() => { result.current.handleOpenSettings(tab); });
        }

        const log = interactionLogger.getLog();
        expect(log).toHaveLength(3);
        expect(log.map(e => e.details.tab)).toEqual(['paths', 'recommender', 'configurations']);
    });

    // Bug 4: the file-picker buttons used to silently fail when the native
    // dialog couldn't open (no display, tkinter missing). They now surface
    // the backend error via window.alert so the user understands *why*
    // nothing is happening, while still leaving the setter untouched.
    describe('pickSettingsPath error surfacing (Bug 4)', () => {
        it('calls window.alert with the backend error message when the picker fails', async () => {
            const { api } = await import('../api');
            (api.pickPath as ReturnType<typeof vi.fn>).mockRejectedValue(
                new Error('tkinter: no display'),
            );
            const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => { });
            const setter = vi.fn();

            const { result } = renderHook(() => useSettings());

            await act(async () => {
                await result.current.pickSettingsPath('file', setter);
            });

            expect(alertSpy).toHaveBeenCalledTimes(1);
            const message = alertSpy.mock.calls[0][0] as string;
            expect(message).toContain('tkinter: no display');
            expect(setter).not.toHaveBeenCalled();

            alertSpy.mockRestore();
        });

        it('does not alert when the picker succeeds', async () => {
            const { api } = await import('../api');
            (api.pickPath as ReturnType<typeof vi.fn>).mockResolvedValue('/tmp/x.xiidm');
            const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => { });
            const setter = vi.fn();

            const { result } = renderHook(() => useSettings());
            await act(async () => {
                await result.current.pickSettingsPath('file', setter);
            });

            expect(alertSpy).not.toHaveBeenCalled();
            expect(setter).toHaveBeenCalledWith('/tmp/x.xiidm');
            alertSpy.mockRestore();
        });

        it('hints at backend version mismatch when the request 404s', async () => {
            // axios error shape with response.status — what the user
            // hits when the picker endpoint isn't on the running
            // backend (stale instance, mismatched code).
            const { api } = await import('../api');
            const axiosLike = Object.assign(new Error('Request failed with status code 404'), {
                response: { status: 404 },
            });
            (api.pickPath as ReturnType<typeof vi.fn>).mockRejectedValue(axiosLike);
            const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => { });

            const { result } = renderHook(() => useSettings());
            await act(async () => {
                await result.current.pickSettingsPath('file', vi.fn());
            });

            expect(alertSpy).toHaveBeenCalledTimes(1);
            const message = alertSpy.mock.calls[0][0] as string;
            expect(message).toContain('Request failed with status code 404');
            expect(message).toContain('http://127.0.0.1:8000');
            expect(message).toMatch(/restart it after pulling the latest code/);
            alertSpy.mockRestore();
        });

        it('hints at backend not running when the request fails with a network error', async () => {
            const { api } = await import('../api');
            const axiosLike = Object.assign(new Error('Network Error'), {
                code: 'ERR_NETWORK',
            });
            (api.pickPath as ReturnType<typeof vi.fn>).mockRejectedValue(axiosLike);
            const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => { });

            const { result } = renderHook(() => useSettings());
            await act(async () => {
                await result.current.pickSettingsPath('file', vi.fn());
            });

            expect(alertSpy).toHaveBeenCalledTimes(1);
            const message = alertSpy.mock.calls[0][0] as string;
            expect(message).toContain('http://127.0.0.1:8000');
            alertSpy.mockRestore();
        });

        it('does not add the backend hint for backend-reported errors (e.g. tkinter missing)', async () => {
            // When the backend itself returns 200 with an `error` field
            // (the picker subprocess died, tkinter missing, …) the
            // problem isn't transport — surfacing the backend hint
            // would be misleading. api.pickPath rethrows the error
            // string as a plain Error, no `response` attached.
            const { api } = await import('../api');
            (api.pickPath as ReturnType<typeof vi.fn>).mockRejectedValue(
                new Error('No module named tkinter'),
            );
            const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => { });

            const { result } = renderHook(() => useSettings());
            await act(async () => {
                await result.current.pickSettingsPath('file', vi.fn());
            });

            const message = alertSpy.mock.calls[0][0] as string;
            expect(message).toContain('No module named tkinter');
            expect(message).not.toContain('http://127.0.0.1:8000');
            alertSpy.mockRestore();
        });
    });
});

describe('useSettings — suggestions shown at first', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('defaults to 3', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.nInitialSuggestions).toBe(3);
    });

    it('loads the persisted value and saves changes to the user config', async () => {
        vi.mocked(api.getUserConfig).mockResolvedValueOnce({ n_initial_suggestions: 5 } as UserConfig);
        const { result } = renderHook(() => useSettings());
        await waitFor(() => expect(result.current.nInitialSuggestions).toBe(5));
        act(() => { result.current.setNInitialSuggestions(8); });
        await waitFor(() => expect(api.saveUserConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ n_initial_suggestions: 8 }),
        ));
    });

    it('is display-only: never sent to /api/config', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.buildConfigRequest()).not.toHaveProperty('n_initial_suggestions');
    });

    it('Cancel restores the value the Settings modal opened with', () => {
        const { result } = renderHook(() => useSettings());
        act(() => { result.current.handleOpenSettings('recommender'); });
        act(() => { result.current.setNInitialSuggestions(7); });
        act(() => { result.current.handleCloseSettings(); });
        expect(result.current.nInitialSuggestions).toBe(3);
    });
});

describe('useSettings — require a first guess', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is off by default', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.requireFirstGuess).toBe(false);
    });

    it('loads the persisted value and saves changes to the user config', async () => {
        vi.mocked(api.getUserConfig).mockResolvedValueOnce({ require_first_guess: true } as UserConfig);
        const { result } = renderHook(() => useSettings());
        await waitFor(() => expect(result.current.requireFirstGuess).toBe(true));
        act(() => { result.current.setRequireFirstGuess(false); });
        await waitFor(() => expect(api.saveUserConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ require_first_guess: false }),
        ));
    });

    it('is display-only: never sent to /api/config', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.buildConfigRequest()).not.toHaveProperty('require_first_guess');
    });

    it('Cancel restores the value the Settings modal opened with', () => {
        const { result } = renderHook(() => useSettings());
        act(() => { result.current.handleOpenSettings('recommender'); });
        act(() => { result.current.setRequireFirstGuess(true); });
        act(() => { result.current.handleCloseSettings(); });
        expect(result.current.requireFirstGuess).toBe(false);
    });
});

describe('useSettings — action pins on the Contingency tab as they appear', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is on by default', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.showPinsOnContingency).toBe(true);
    });

    it('loads the persisted value and saves changes to the user config', async () => {
        vi.mocked(api.getUserConfig).mockResolvedValueOnce({ contingency_pins_on_arrival: false } as UserConfig);
        const { result } = renderHook(() => useSettings());
        await waitFor(() => expect(result.current.showPinsOnContingency).toBe(false));
        act(() => { result.current.setShowPinsOnContingency(true); });
        await waitFor(() => expect(api.saveUserConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ contingency_pins_on_arrival: true }),
        ));
    });

    it('ignores the former show_pins_on_contingency, saved off whether chosen or not', async () => {
        vi.mocked(api.getUserConfig).mockResolvedValueOnce({ show_pins_on_contingency: false } as unknown as UserConfig);
        const { result } = renderHook(() => useSettings());
        await waitFor(() => expect(api.getUserConfig).toHaveBeenCalled());
        expect(result.current.showPinsOnContingency).toBe(true);
    });

    it('is display-only: never sent to /api/config', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.buildConfigRequest()).not.toHaveProperty('contingency_pins_on_arrival');
    });

    it('Cancel restores the value the Settings modal opened with', () => {
        const { result } = renderHook(() => useSettings());
        act(() => { result.current.handleOpenSettings('configurations'); });
        act(() => { result.current.setShowPinsOnContingency(false); });
        act(() => { result.current.handleCloseSettings(); });
        expect(result.current.showPinsOnContingency).toBe(true);
    });
});

describe('useSettings — tables on the other screen', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is on by default and published for the table windows', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.tablesBesideApp).toBe(true);
        expect(tablesBesideApp()).toBe(true);
    });

    it('loads the persisted value, publishes it, saves changes, and stays off /api/config', async () => {
        vi.mocked(api.getUserConfig).mockResolvedValueOnce({ tables_beside_app: false } as UserConfig);
        const { result } = renderHook(() => useSettings());
        await waitFor(() => expect(result.current.tablesBesideApp).toBe(false));
        expect(tablesBesideApp()).toBe(false);
        act(() => { result.current.setTablesBesideApp(true); });
        await waitFor(() => expect(api.saveUserConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ tables_beside_app: true }),
        ));
        expect(tablesBesideApp()).toBe(true);
        expect(result.current.buildConfigRequest()).not.toHaveProperty('tables_beside_app');
    });
});

describe('useSettings — SLDs in the detached window they are opened from', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is on by default', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.sldInDetachedWindow).toBe(true);
    });

    it('loads the persisted value and saves changes to the user config', async () => {
        vi.mocked(api.getUserConfig).mockResolvedValueOnce({ sld_in_detached_window: false } as UserConfig);
        const { result } = renderHook(() => useSettings());
        await waitFor(() => expect(result.current.sldInDetachedWindow).toBe(false));
        act(() => { result.current.setSldInDetachedWindow(true); });
        await waitFor(() => expect(api.saveUserConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ sld_in_detached_window: true }),
        ));
    });

    it('is display-only: never sent to /api/config', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.buildConfigRequest()).not.toHaveProperty('sld_in_detached_window');
    });

    it('Cancel restores the value the Settings modal opened with', () => {
        const { result } = renderHook(() => useSettings());
        act(() => { result.current.handleOpenSettings('configurations'); });
        act(() => { result.current.setSldInDetachedWindow(false); });
        act(() => { result.current.handleCloseSettings(); });
        expect(result.current.sldInDetachedWindow).toBe(true);
    });
});

describe('useSettings — production sites on the Context map', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('draws sites from 200 MW by default', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.contextSiteMinMw).toBe(200);
    });

    it('loads the persisted threshold and saves changes to the user config', async () => {
        vi.mocked(api.getUserConfig).mockResolvedValueOnce({ context_site_min_mw: 120 } as UserConfig);
        const { result } = renderHook(() => useSettings());
        await waitFor(() => expect(result.current.contextSiteMinMw).toBe(120));
        act(() => { result.current.setContextSiteMinMw(75); });
        await waitFor(() => expect(api.saveUserConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ context_site_min_mw: 75 }),
        ));
    });

    it('ignores a persisted value that is not a number', async () => {
        vi.mocked(api.getUserConfig).mockResolvedValueOnce({ context_site_min_mw: null } as unknown as UserConfig);
        const { result } = renderHook(() => useSettings());
        await waitFor(() => expect(api.getUserConfig).toHaveBeenCalled());
        expect(result.current.contextSiteMinMw).toBe(200);
    });

    it('persists the default, not NaN, while the field is retyped', async () => {
        vi.mocked(api.getUserConfig).mockResolvedValueOnce({ context_site_min_mw: 120 } as UserConfig);
        const { result } = renderHook(() => useSettings());
        await waitFor(() => expect(result.current.contextSiteMinMw).toBe(120));
        act(() => { result.current.setContextSiteMinMw(Number.NaN); });
        await waitFor(() => expect(api.saveUserConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ context_site_min_mw: 200 }),
        ));
    });

    it('is display-only: never sent to /api/config', () => {
        const { result } = renderHook(() => useSettings());
        expect(result.current.buildConfigRequest()).not.toHaveProperty('context_site_min_mw');
    });

    it('Cancel restores the value the Settings modal opened with', () => {
        const { result } = renderHook(() => useSettings());
        act(() => { result.current.handleOpenSettings('configurations'); });
        act(() => { result.current.setContextSiteMinMw(50); });
        act(() => { result.current.handleCloseSettings(); });
        expect(result.current.contextSiteMinMw).toBe(200);
    });
});

// The image of the Space draws the grids of the game with these settings as they
// are written (expert_backend/gateway/prepare.py), the backend's defaults standing
// for what they leave out. The page has to send the same, or these diagrams are
// never found.
describe('useSettings — the bundled settings, as a game study sends them', () => {
    it('sends config.default.json unchanged, and the defaults of the backend', () => {
        const bundled = JSON.parse(readFileSync(resolve(__dirname, '../../../config.default.json'), 'utf-8'));
        const { result } = renderHook(() => useSettings());

        const { allowed_action_types, model, compute_overflow_graph, ...sent } =
            result.current.configRequestFromUserConfig(bundled);

        expect({ allowed_action_types, model, compute_overflow_graph })
            .toEqual({ allowed_action_types: [], model: 'expert', compute_overflow_graph: true });
        expect(bundled).toMatchObject(sent);
    });
});

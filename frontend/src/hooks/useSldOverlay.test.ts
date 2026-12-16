// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { sldStateActionId, useSldOverlay } from './useSldOverlay';

vi.mock('../api', () => ({
    api: {
        getNSld: vi.fn(),
        getN1Sld: vi.fn(),
        getContingencySld: vi.fn(),
        getActionVariantSld: vi.fn(),
    }
}));

vi.mock('../utils/interactionLogger', () => ({
    interactionLogger: { record: vi.fn() },
}));

import { api } from '../api';
import { interactionLogger } from '../utils/interactionLogger';

describe('useSldOverlay', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('initializes with null vlOverlay', () => {
        const { result } = renderHook(() => useSldOverlay('n'));
        expect(result.current.vlOverlay).toBeNull();
    });

    it('initializes selectedContingencyForSld ref with an empty list', () => {
        const { result } = renderHook(() => useSldOverlay('n'));
        expect(result.current.selectedContingencyForSld.current).toEqual([]);
    });

    it('handleVlDoubleClick sets vlOverlay with loading state', () => {
        vi.mocked(api.getNSld).mockImplementation(() => new Promise(() => { /* never resolves */ }));
        const { result } = renderHook(() => useSldOverlay('n'));

        act(() => {
            result.current.handleVlDoubleClick('action_1', 'VL_400');
        });

        expect(result.current.vlOverlay).not.toBeNull();
        expect(result.current.vlOverlay!.vlName).toBe('VL_400');
        expect(result.current.vlOverlay!.actionId).toBe('action_1');
        expect(result.current.vlOverlay!.loading).toBe(true);
        expect(result.current.vlOverlay!.svg).toBeNull();
    });

    it('handleVlDoubleClick logs interaction', () => {
        vi.mocked(api.getNSld).mockImplementation(() => new Promise(() => { /* never resolves */ }));
        const { result } = renderHook(() => useSldOverlay('n'));

        act(() => {
            result.current.handleVlDoubleClick('action_1', 'VL_400');
        });

        expect(interactionLogger.record).toHaveBeenCalledWith('sld_overlay_opened', {
            vl_name: 'VL_400',
            action_id: 'action_1',
            forced_tab: null,
            from_tab: null,
            window: null,
        });
    });

    it('handleVlDoubleClick uses correct initial tab based on activeTab', () => {
        vi.mocked(api.getN1Sld).mockImplementation(() => new Promise(() => { /* never resolves */ }));
        const { result } = renderHook(() => useSldOverlay('contingency'));

        act(() => {
            result.current.handleVlDoubleClick('act1', 'VL_220');
        });

        expect(result.current.vlOverlay!.tab).toBe('contingency');
    });

    it('handleVlDoubleClick sets tab to action for action activeTab', () => {
        vi.mocked(api.getActionVariantSld).mockImplementation(() => new Promise(() => { /* never resolves */ }));
        const { result } = renderHook(() => useSldOverlay('action'));

        act(() => {
            result.current.handleVlDoubleClick('act1', 'VL_63');
        });

        expect(result.current.vlOverlay!.tab).toBe('action');
    });

    it('handleVlDoubleClick forceTab overrides the activeTab-derived initial tab', () => {
        // The overflow-graph pin double-click drills straight into the
        // post-action SLD regardless of which main tab is active.
        vi.mocked(api.getActionVariantSld).mockImplementation(() => new Promise(() => { /* never resolves */ }));
        const { result } = renderHook(() => useSldOverlay('n'));

        act(() => {
            result.current.handleVlDoubleClick('act1', 'VL_63', 'action');
        });

        expect(result.current.vlOverlay!.tab).toBe('action');
        expect(api.getActionVariantSld).toHaveBeenCalled();
    });

    it('handleOverlayClose sets vlOverlay to null', () => {
        vi.mocked(api.getNSld).mockImplementation(() => new Promise(() => { /* never resolves */ }));
        const { result } = renderHook(() => useSldOverlay('n'));

        act(() => {
            result.current.handleVlDoubleClick('act1', 'VL_400');
        });
        expect(result.current.vlOverlay).not.toBeNull();

        act(() => {
            result.current.handleOverlayClose();
        });
        expect(result.current.vlOverlay).toBeNull();
    });

    it('handleOverlayClose logs interaction', () => {
        const { result } = renderHook(() => useSldOverlay('n'));
        act(() => {
            result.current.handleOverlayClose();
        });
        expect(interactionLogger.record).toHaveBeenCalledWith('sld_overlay_closed');
    });

    it('handleOverlaySldTabChange does nothing when vlOverlay is null', () => {
        const { result } = renderHook(() => useSldOverlay('n'));
        act(() => {
            result.current.handleOverlaySldTabChange('contingency');
        });
        // No error thrown, no overlay set
        expect(result.current.vlOverlay).toBeNull();
    });

    it('handleOverlaySldTabChange logs interaction when vlOverlay exists', () => {
        vi.mocked(api.getNSld).mockImplementation(() => new Promise(() => { /* never resolves */ }));
        const { result } = renderHook(() => useSldOverlay('n'));

        act(() => {
            result.current.handleVlDoubleClick('act1', 'VL_400');
        });

        vi.mocked(api.getN1Sld).mockImplementation(() => new Promise(() => { /* never resolves */ }));
        act(() => {
            result.current.handleOverlaySldTabChange('contingency');
        });

        expect(interactionLogger.record).toHaveBeenCalledWith('sld_overlay_tab_changed', {
            tab: 'contingency',
            vl_name: 'VL_400',
        });
    });

    it('setVlOverlay allows direct state manipulation', () => {
        const { result } = renderHook(() => useSldOverlay('n'));

        act(() => {
            result.current.setVlOverlay({
                vlName: 'VL_TEST',
                actionId: null,
                svg: '<svg/>',
                sldMetadata: null,
                loading: false,
                error: null,
                tab: 'n',
            });
        });

        expect(result.current.vlOverlay).not.toBeNull();
        expect(result.current.vlOverlay!.vlName).toBe('VL_TEST');
    });

    it('fetchSldVariant resolves and populates vlOverlay with N SLD data', async () => {
        vi.mocked(api.getNSld).mockResolvedValue({
            svg: '<svg>N-SLD</svg>',
            sld_metadata: '{"nodes":[]}',
        });

        const { result } = renderHook(() => useSldOverlay('n'));

        act(() => {
            result.current.handleVlDoubleClick('act1', 'VL_400');
        });

        // Wait for the async fetch to complete
        await vi.waitFor(() => {
            expect(result.current.vlOverlay!.loading).toBe(false);
        });

        expect(result.current.vlOverlay!.svg).toBe('<svg>N-SLD</svg>');
        expect(result.current.vlOverlay!.sldMetadata).toBe('{"nodes":[]}');
    });

    it('carries the Loading view of each SLD: its branch loading, and its change on N-1 / action', async () => {
        vi.mocked(api.getNSld).mockResolvedValue({
            svg: '<svg>N-SLD</svg>', sld_metadata: null, voltage_level_id: 'VL_400',
            branch_loading: { L1: [40, 41] },
        });
        vi.mocked(api.getActionVariantSld).mockResolvedValue({
            svg: '<svg>ACT-SLD</svg>', sld_metadata: null, action_id: 'act1', voltage_level_id: 'VL_400',
            branch_loading: { L1: [70, 71] },
            loading_deltas: { L1: { delta: 30, category: 'positive' } },
        });
        const { result } = renderHook(() => useSldOverlay('n'));

        act(() => {
            result.current.handleVlDoubleClick('act1', 'VL_400');
        });
        await vi.waitFor(() => {
            expect(result.current.vlOverlay!.loading).toBe(false);
        });
        expect(result.current.vlOverlay!.branch_loading).toEqual({ L1: [40, 41] });
        expect(result.current.vlOverlay!.loading_deltas).toBeUndefined();

        act(() => {
            result.current.handleOverlaySldTabChange('action');
        });
        await vi.waitFor(() => {
            expect(result.current.vlOverlay!.svg).toBe('<svg>ACT-SLD</svg>');
        });
        expect(result.current.vlOverlay!.branch_loading).toEqual({ L1: [70, 71] });
        expect(result.current.vlOverlay!.loading_deltas).toEqual({ L1: { delta: 30, category: 'positive' } });
    });

    it('fetchSldVariant handles error gracefully', async () => {
        vi.mocked(api.getNSld).mockRejectedValue({
            response: { data: { detail: 'Network error' } },
        });

        const { result } = renderHook(() => useSldOverlay('n'));

        act(() => {
            result.current.handleVlDoubleClick('act1', 'VL_400');
        });

        await vi.waitFor(() => {
            expect(result.current.vlOverlay!.loading).toBe(false);
        });

        expect(result.current.vlOverlay!.error).toBe('Network error');
        expect(result.current.vlOverlay!.svg).toBeNull();
    });

    // Regression for the "Action '' not found in last analysis
    // result" bug: the operator opens the SLD overlay from the
    // N tab (actionId = '') with a remedial action already
    // selected, then clicks the ACTION sub-tab inside the overlay.
    // Previously, handleOverlaySldTabChange forwarded the stored
    // actionId ('') and the backend rejected the request. The
    // hook now falls back to the `liveSelectedActionId` it was
    // instantiated with so a real action id reaches the API.
    describe('action sub-tab fallback (Action "" not found bug)', () => {
        it('falls back to liveSelectedActionId when vlOverlay.actionId is empty', async () => {
            vi.mocked(api.getNSld).mockResolvedValue({
                svg: '<svg>N-SLD</svg>',
                sld_metadata: null,
            });
            vi.mocked(api.getActionVariantSld).mockResolvedValue({
                svg: '<svg>ACT-SLD</svg>',
                sld_metadata: null,
                flow_deltas: {},
                reactive_flow_deltas: {},
                asset_deltas: {},
                changed_switches: {},
            });

            // The hook is instantiated from the main (N) tab with
            // an already-selected action 'ACT_42'.
            const { result } = renderHook(() => useSldOverlay('n', 'ACT_42'));

            // Open the SLD with an empty actionId — this is what
            // App.tsx USED to do when the activeTab was 'n'.
            act(() => {
                result.current.handleVlDoubleClick('', 'VL_400');
            });
            await vi.waitFor(() => {
                expect(result.current.vlOverlay!.loading).toBe(false);
            });
            // Clear mocks so we only see the upcoming call.
            vi.mocked(api.getActionVariantSld).mockClear();

            // Now the user flips the overlay sub-tab to 'action'.
            act(() => {
                result.current.handleOverlaySldTabChange('action');
            });
            await vi.waitFor(() => {
                expect(result.current.vlOverlay!.loading).toBe(false);
            });

            // The API must have been called with the LIVE
            // selectedActionId ('ACT_42'), NOT with the empty
            // actionId stored on vlOverlay. This proves the
            // fallback kicked in.
            expect(api.getActionVariantSld).toHaveBeenCalledWith('ACT_42', 'VL_400');
            // And the overlay now holds the resolved action id so
            // subsequent highlight passes can find it.
            expect(result.current.vlOverlay!.actionId).toBe('ACT_42');
            // No error should have been set.
            expect(result.current.vlOverlay!.error).toBeNull();
        });

        it('shows a friendly error when no action is available at all', async () => {
            vi.mocked(api.getNSld).mockResolvedValue({
                svg: '<svg>N-SLD</svg>',
                sld_metadata: null,
            });
            // No liveSelectedActionId passed → the fallback has
            // nothing to fall back to.
            const { result } = renderHook(() => useSldOverlay('n'));

            act(() => {
                result.current.handleVlDoubleClick('', 'VL_400');
            });
            await vi.waitFor(() => {
                expect(result.current.vlOverlay!.loading).toBe(false);
            });

            act(() => {
                result.current.handleOverlaySldTabChange('action');
            });
            await vi.waitFor(() => {
                expect(result.current.vlOverlay!.loading).toBe(false);
            });

            // No API call should have been issued (we don't want
            // the backend to see the empty-string id and throw).
            expect(api.getActionVariantSld).not.toHaveBeenCalled();
            // Instead, a friendly inline error is shown.
            expect(result.current.vlOverlay!.error).toMatch(/no action selected/i);
        });

        it('prefers the explicit actionId when one is stored on vlOverlay', async () => {
            vi.mocked(api.getActionVariantSld).mockResolvedValue({
                svg: '<svg>ACT-SLD</svg>',
                sld_metadata: null,
                flow_deltas: {},
                reactive_flow_deltas: {},
                asset_deltas: {},
                changed_switches: {},
            });

            // Hook instantiated with a "live" selection of ACT_B,
            // but the overlay was opened with the explicit
            // argument ACT_A — the explicit id must win.
            const { result } = renderHook(() => useSldOverlay('action', 'ACT_B'));

            act(() => {
                result.current.handleVlDoubleClick('ACT_A', 'VL_400');
            });
            await vi.waitFor(() => {
                expect(result.current.vlOverlay!.loading).toBe(false);
            });

            // First call uses the explicit ACT_A.
            expect(api.getActionVariantSld).toHaveBeenCalledWith('ACT_A', 'VL_400');
        });
    });

    describe('refreshCurrentIfAction', () => {
        // Regression: before this wiring a manual re-simulation (MW edit
        // on load-shedding / curtailment, tap edit on PST) updated
        // `result.actions[actionId]` but the SLD overlay kept showing
        // the pre-resimulation highlights and flow deltas because
        // `vlOverlay.svg` was stale.
        it('re-fetches the SLD when the overlay matches the given action', async () => {
            vi.mocked(api.getActionVariantSld).mockResolvedValue({
                svg: '<svg>SLD_v1</svg>',
                sld_metadata: null,
                flow_deltas: {},
                reactive_flow_deltas: {},
                asset_deltas: {},
                changed_switches: {},
            } as unknown as Awaited<ReturnType<typeof api.getActionVariantSld>>);
            const { result } = renderHook(() => useSldOverlay('action'));

            act(() => {
                result.current.handleVlDoubleClick('ACT_LS', 'VL_400');
            });
            await vi.waitFor(() => {
                expect(result.current.vlOverlay!.loading).toBe(false);
            });
            expect(api.getActionVariantSld).toHaveBeenCalledTimes(1);

            act(() => {
                result.current.refreshCurrentIfAction('ACT_LS');
            });
            await vi.waitFor(() => {
                expect(api.getActionVariantSld).toHaveBeenCalledTimes(2);
            });
            expect(api.getActionVariantSld).toHaveBeenLastCalledWith('ACT_LS', 'VL_400');
        });

        it('does nothing when the overlay is closed', () => {
            const { result } = renderHook(() => useSldOverlay('n'));
            expect(result.current.vlOverlay).toBeNull();

            act(() => {
                result.current.refreshCurrentIfAction('ACT_LS');
            });

            expect(api.getActionVariantSld).not.toHaveBeenCalled();
        });

        it('does nothing when the overlay is open on a DIFFERENT action', async () => {
            vi.mocked(api.getActionVariantSld).mockResolvedValue({
                svg: '<svg/>',
                sld_metadata: null,
                flow_deltas: {},
                reactive_flow_deltas: {},
                asset_deltas: {},
                changed_switches: {},
            } as unknown as Awaited<ReturnType<typeof api.getActionVariantSld>>);
            const { result } = renderHook(() => useSldOverlay('action'));

            act(() => {
                result.current.handleVlDoubleClick('ACT_A', 'VL_400');
            });
            await vi.waitFor(() => {
                expect(result.current.vlOverlay!.loading).toBe(false);
            });
            vi.mocked(api.getActionVariantSld).mockClear();

            act(() => {
                result.current.refreshCurrentIfAction('ACT_OTHER');
            });

            expect(api.getActionVariantSld).not.toHaveBeenCalled();
        });
    });

    // The overflow analysis's state: the N-1 with the lines its graph cut
    // disconnected — the card `AnalysisResult.overflow_cut_action_id` names.
    describe('Overflow sub-tab', () => {
        const actSld = (svg: string) => ({
            svg, sld_metadata: null, flow_deltas: {}, reactive_flow_deltas: {}, asset_deltas: {}, changed_switches: {},
            branch_loading: { L1: [90, 91] }, loading_deltas: { L1: { delta: 20, category: 'positive' } },
        } as unknown as Awaited<ReturnType<typeof api.getActionVariantSld>>);

        it('draws the overflow analysis\'s card, keeping the selected action for the Action sub-tab', async () => {
            vi.mocked(api.getN1Sld).mockResolvedValue({ svg: '<svg>N1</svg>', sld_metadata: null });
            vi.mocked(api.getActionVariantSld).mockResolvedValue(actSld('<svg>CUT</svg>'));
            const { result } = renderHook(() => useSldOverlay('contingency', 'ACT_42'));
            result.current.overflowCutActionIdForSld.current = 'disco_L1+disco_L2';
            act(() => { result.current.handleVlDoubleClick('ACT_42', 'VL_400'); });
            await vi.waitFor(() => { expect(result.current.vlOverlay!.loading).toBe(false); });

            act(() => { result.current.handleOverlaySldTabChange('overflow'); });
            await vi.waitFor(() => { expect(result.current.vlOverlay!.svg).toBe('<svg>CUT</svg>'); });
            expect(api.getActionVariantSld).toHaveBeenCalledWith('disco_L1+disco_L2', 'VL_400');
            const overlay = result.current.vlOverlay!;
            expect(overlay.tab).toBe('overflow');
            expect(overlay.overflowActionId).toBe('disco_L1+disco_L2');
            expect(overlay.actionId).toBe('ACT_42');
            expect(overlay.loading_deltas).toEqual({ L1: { delta: 20, category: 'positive' } });
            expect(sldStateActionId(overlay)).toBe('disco_L1+disco_L2');
            expect(sldStateActionId({ ...overlay, tab: 'action' })).toBe('ACT_42');
            expect(sldStateActionId({ ...overlay, tab: 'contingency' })).toBeNull();
        });

        it('says so before any analysis', async () => {
            vi.mocked(api.getN1Sld).mockResolvedValue({ svg: '<svg>N1</svg>', sld_metadata: null });
            const { result } = renderHook(() => useSldOverlay('contingency'));
            act(() => { result.current.handleVlDoubleClick('', 'VL_400'); });
            await vi.waitFor(() => { expect(result.current.vlOverlay!.loading).toBe(false); });
            act(() => { result.current.handleOverlaySldTabChange('overflow'); });
            await vi.waitFor(() => { expect(result.current.vlOverlay!.loading).toBe(false); });
            expect(api.getActionVariantSld).not.toHaveBeenCalled();
            expect(result.current.vlOverlay!.error).toBe('No overflow analysis yet: run Analyze & Suggest first.');
        });

        it('opens on it from Overflow Analysis & Actions once the analysis has its card — a selected action too', () => {
            vi.mocked(api.getActionVariantSld).mockImplementation(() => new Promise(() => { /* never resolves */ }));
            vi.mocked(api.getN1Sld).mockImplementation(() => new Promise(() => { /* never resolves */ }));
            const { result } = renderHook(() => useSldOverlay('overflow', 'ACT_42'));
            // No card yet: the N-1 the graph is built from, or the selected action.
            act(() => { result.current.handleVlDoubleClick('', 'VL_400'); });
            expect(result.current.vlOverlay!.tab).toBe('contingency');
            act(() => { result.current.handleVlDoubleClick('ACT_42', 'VL_400'); });
            expect(result.current.vlOverlay!.tab).toBe('action');

            result.current.overflowCutActionIdForSld.current = 'disco_L1';
            act(() => { result.current.handleVlDoubleClick('ACT_42', 'VL_400'); });
            expect(result.current.vlOverlay!.tab).toBe('overflow');
            expect(api.getActionVariantSld).toHaveBeenLastCalledWith('disco_L1', 'VL_400');
            // A pin still opens its action.
            act(() => { result.current.handleVlDoubleClick('ACT_42', 'VL_400', 'action'); });
            expect(result.current.vlOverlay!.tab).toBe('action');
        });

        it('is refreshed with its card', async () => {
            vi.mocked(api.getActionVariantSld).mockResolvedValue(actSld('<svg>CUT</svg>'));
            const { result } = renderHook(() => useSldOverlay('overflow'));
            result.current.overflowCutActionIdForSld.current = 'disco_L1';
            act(() => { result.current.handleVlDoubleClick('', 'VL_400'); });
            await vi.waitFor(() => { expect(result.current.vlOverlay!.overflowActionId).toBe('disco_L1'); });
            vi.mocked(api.getActionVariantSld).mockClear();
            act(() => { result.current.refreshCurrentIfAction('disco_L1'); });
            expect(api.getActionVariantSld).toHaveBeenCalledWith('disco_L1', 'VL_400');
        });
    });

    // A gesture in a detached tab's window opens the SLD there (`hostTab`),
    // on that tab's sub-tab — unless the operator keeps SLDs in the main one.
    describe('the window it shows in', () => {
        const pending = () => new Promise<never>(() => { /* never resolves */ });
        const detached = { contingency: {}, action: {} };
        beforeEach(() => {
            vi.mocked(api.getNSld).mockImplementation(pending);
            vi.mocked(api.getContingencySld).mockImplementation(pending);
            vi.mocked(api.getActionVariantSld).mockImplementation(pending);
        });

        it('opens in the detached window of the gesture, on its tab\'s sub-tab rather than the main window\'s', () => {
            const { result } = renderHook(() => useSldOverlay('n', null, { detachedTabs: detached }));
            act(() => { result.current.handleVlDoubleClick('', 'VL_400', undefined, 'contingency'); });
            expect(result.current.vlOverlay!.hostTab).toBe('contingency');
            expect(result.current.vlOverlay!.tab).toBe('contingency');
            expect(api.getContingencySld).toHaveBeenCalled();
            expect(interactionLogger.record).toHaveBeenCalledWith('sld_overlay_opened', {
                vl_name: 'VL_400', action_id: '', forced_tab: null, from_tab: 'contingency', window: 'contingency',
            });
        });

        it('opens in the main window from an attached tab, or from no tab at all (an action card, a lever)', () => {
            const { result } = renderHook(() => useSldOverlay('contingency', null, { detachedTabs: detached }));
            act(() => { result.current.handleVlDoubleClick('', 'VL_400', undefined, 'n'); });
            expect(result.current.vlOverlay!.hostTab).toBeNull();
            expect(result.current.vlOverlay!.tab).toBe('n');
            act(() => { result.current.handleVlDoubleClick('act1', 'VL_400'); });
            expect(result.current.vlOverlay!.hostTab).toBeNull();
            expect(result.current.vlOverlay!.tab).toBe('contingency');
        });

        it('keeps every SLD in the main window when the setting says so — on the sub-tab of the gesture', () => {
            const { result } = renderHook(() => useSldOverlay('n', null, { detachedTabs: detached, inDetachedWindow: false }));
            act(() => { result.current.handleVlDoubleClick('act1', 'VL_400', undefined, 'action'); });
            expect(result.current.vlOverlay!.hostTab).toBeNull();
            expect(result.current.vlOverlay!.tab).toBe('action');
            expect(interactionLogger.record).toHaveBeenCalledWith('sld_overlay_opened', expect.objectContaining({
                from_tab: 'action', window: null,
            }));
        });

        it('a forced sub-tab (a pin) still opens in the window of the gesture', () => {
            const { result } = renderHook(() => useSldOverlay('n', null, { detachedTabs: detached }));
            act(() => { result.current.handleVlDoubleClick('act1', 'VL_63', 'action', 'contingency'); });
            expect(result.current.vlOverlay!.tab).toBe('action');
            expect(result.current.vlOverlay!.hostTab).toBe('contingency');
        });

        it('comes back to the main window with its window, for good — a new detach does not take it back', () => {
            const { result, rerender } = renderHook(
                ({ tabs }: { tabs: Record<string, unknown> }) => useSldOverlay('n', null, { detachedTabs: tabs }),
                { initialProps: { tabs: detached as Record<string, unknown> } },
            );
            act(() => { result.current.handleVlDoubleClick('', 'VL_400', undefined, 'contingency'); });
            expect(result.current.vlOverlay!.hostTab).toBe('contingency');

            rerender({ tabs: { action: {} } });
            expect(result.current.vlOverlay!.hostTab).toBeNull();
            expect(result.current.vlOverlay!.vlName).toBe('VL_400');
            rerender({ tabs: detached });
            expect(result.current.vlOverlay!.hostTab).toBeNull();
        });
    });
});

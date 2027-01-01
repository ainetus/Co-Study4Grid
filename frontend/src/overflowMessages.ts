// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study. 

import type { ActionOverviewFilters, ScreenGesture } from './types';

/**
 * What the hierarchical overflow viewer, a page of its own in a frame, and
 * the app tell each other (`postMessage`): `hooks/useOverflowIframe.ts` ⇄
 * `expert_backend/services/overflow_overlay.py`.
 * docs/features/interactive-overflow-analysis.md § 8.
 */

export interface OverflowIframeScreenRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

export type IframeToParentMessage =
    // `title`: what heads the viewer's sidebar, named after the time of the analysis.
    | { type: 'cs4g:overlay-ready'; title?: string }
    | {
        type: 'cs4g:pin-clicked';
        actionId: string;
        screenRect?: OverflowIframeScreenRect;
    }
    | {
        type: 'cs4g:pin-double-clicked';
        actionId: string;
        substation: string;
    }
    | {
        type: 'cs4g:overflow-unsimulated-pin-double-clicked';
        actionId: string;
    }
    | {
        type: 'cs4g:overflow-filter-changed';
        filters: ActionOverviewFilters;
    }
    | {
        type: 'cs4g:overflow-layer-toggled';
        key: string;
        label: string;
        visible: boolean;
    }
    | {
        type: 'cs4g:overflow-select-all-layers';
        visible: boolean;
    }
    | {
        type: 'cs4g:overflow-node-double-clicked';
        name: string;
    }
    | {
        type: 'cs4g:overflow-pins-toggled';
        enabled: boolean;
    }
    | FrameGestureMessage;

/**
 * What the viewer tells of the gestures made in it, for the interaction log
 * (`expert_backend/services/overflow_gestures.py` ⇄ `utils/screenLog.ts`).
 */
export type FrameGestureMessage =
    // The pointer moves — `elsewhere`: to another control; `dragging`: in the drag of that rank —, or the wheel turns.
    | { type: 'cs4g:pointer'; time: number; at: [number, number]; elsewhere?: boolean; dragging?: number; turns?: number[]; aside?: number }
    | {
        // Before the viewer reacts to it: what it posts until `done` comes from it.
        type: 'cs4g:gesture';
        gesture: Omit<ScreenGesture, 'n' | 'window'>;
        /** How the control pressed reads. */
        label?: string;
        /** The pointer at rest: the hover text it reads, '' for none. */
        tooltip?: string;
    }
    | { type: 'cs4g:gesture-done' }
    // The button is up: what its drag was, in whole.
    | { type: 'cs4g:dragged'; mover: FrameMover }
    | { type: 'cs4g:view-changed'; x: number; y: number; w: number; h: number; mover?: FrameMover }
    | { type: 'cs4g:scrolled'; area: string; top: number; left: number; mover?: FrameMover };

/** The wheel, or the press that drags, which moves something in the viewer: its `rank` there as long as it goes on. */
export type FrameMover = Omit<ScreenGesture, 'n' | 'window'> & { rank: number };

export type IframeToParentMessageType = IframeToParentMessage['type'];

export type ParentToIframeMessage =
    | {
        type: 'cs4g:pins';
        visible: boolean;
        pins: ReadonlyArray<unknown>;
    }
    | {
        type: 'cs4g:filters';
        filters: ActionOverviewFilters;
    }
    | {
        // Total execution time (seconds) for creating + generating the
        // overflow analysis graph. Posted by the React parent once the
        // step-2 ``result`` event arrives — the overlay JS renders it
        // as a subtitle just below the sidebar ``<h1>`` so the operator
        // can see how long the graph took to produce.
        type: 'cs4g:overflow-meta';
        overflowGraphTime: number | null;
    }
    | {
        // Light/dark theme of the host app. Posted on overlay-ready and
        // whenever the parent's `<html data-theme>` flips, so the
        // embedded overflow viewer can match the surrounding chrome.
        type: 'cs4g:theme';
        theme: 'light' | 'dark';
    };

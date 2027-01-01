// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// The action pins drawn into a mounted NAD — the Geo view of Overflow
// Analysis & Actions, and the Contingency (N-1) tab when the operator
// shows them there — with their gestures and their card.

import { useCallback, useEffect, useMemo, type RefObject } from 'react';
import type { FeedRevealState, TabId } from '../types';
import { interactionLogger } from '../utils/interactionLogger';
import { applyActionOverviewPins, rescaleActionOverviewPins } from '../utils/svg/actionPinRender';
import type { ActionPinInfo, CombinedPinInfo } from '../utils/svg/actionPinData';
import type { OverflowPin } from '../utils/svg/overflowPinPayload';
import { usePinPopover, type PinPopoverState } from './usePinPopover';

export interface PinSet {
    pins: ActionPinInfo[];
    combinedPins: CombinedPinInfo[];
    unsimulatedPins: ActionPinInfo[];
}

export const NO_PINS: PinSet = { pins: [], combinedPins: [], unsimulatedPins: [] };

interface ActionPinLayerArgs {
    /** The tab the pins are on: said by their events. */
    tab: TabId;
    containerRef: RefObject<HTMLDivElement | null>;
    /** The `<svg>` mounted in the container: the pins go into it, again whenever it is replaced. */
    svg: unknown;
    /** On screen: the pins keep their screen size as the view moves. */
    visible: boolean;
    /** The pins to draw (none: the layer goes). */
    shown: PinSet;
    selectedActionIds?: Set<string>;
    rejectedActionIds?: Set<string>;
    feedReveal?: FeedRevealState;
    /** Single click on a pin: the feed scrolls to (reveals) its card. */
    onPinPreview?: (actionId: string) => void;
    /** A pin's card activated — or a pin double-clicked when its substation is unknown. */
    onActionSelect: (actionId: string) => void;
    /** Double-click on a simulated pin: its substation's post-action SLD. */
    onPinDoubleClick?: (actionId: string, substation: string) => void;
    /** The hierarchical view's pins: the substation each action is anchored on. */
    overflowPins?: readonly OverflowPin[];
    /** Double-click on an un-simulated pin: simulate it. */
    onSimulateUnsimulatedAction?: (actionId: string) => void;
    /** Other layers kept at screen size with the pins (the Geo view's graph), and what redraws them. */
    rescaleAlso?: (container: HTMLElement) => void;
    rescaleKey?: unknown;
}

/**
 * Appended to the SVG itself, so the viewBox pan / zoom moves them; kept at
 * a constant screen size by watching the viewBox (one rescale per frame at
 * most — the container's width gives the scale). A click opens the pin's
 * card (`overview_pin_clicked`), a double-click opens the substation's SLD
 * (simulated) or simulates it (un-simulated, `overview_unsimulated_pin_simulated`).
 */
export function useActionPinLayer({
    tab, containerRef, svg, visible, shown, selectedActionIds, rejectedActionIds, feedReveal,
    onPinPreview, onActionSelect, onPinDoubleClick, overflowPins, onSimulateUnsimulatedAction,
    rescaleAlso, rescaleKey,
}: ActionPinLayerArgs): PinPopoverState {
    const popover = usePinPopover(containerRef);
    const { open: openPopover, dismiss: dismissPopover } = popover;

    const handlePinClick = useCallback((actionId: string, screenPos: { x: number; y: number }) => {
        interactionLogger.record('overview_pin_clicked', { action_id: actionId, tab });
        openPopover(actionId, screenPos);
        onPinPreview?.(actionId);
    }, [tab, openPopover, onPinPreview]);
    const substationOf = useMemo(() => new Map((overflowPins ?? []).map(p => [p.actionId, p.substation] as const)), [overflowPins]);
    const handlePinDoubleClick = useCallback((actionId: string) => {
        dismissPopover();
        const substation = substationOf.get(actionId);
        if (onPinDoubleClick && substation) {
            onPinDoubleClick(actionId, substation);
            return;
        }
        // No substation known: drill into the action instead.
        interactionLogger.record('overview_pin_double_clicked', { action_id: actionId, tab });
        onActionSelect(actionId);
    }, [tab, dismissPopover, substationOf, onPinDoubleClick, onActionSelect]);
    const handleUnsimulatedPinDoubleClick = useCallback((actionId: string) => {
        interactionLogger.record('overview_unsimulated_pin_simulated', { action_id: actionId, tab });
        dismissPopover();
        if (onSimulateUnsimulatedAction) onSimulateUnsimulatedAction(actionId);
        else onActionSelect(actionId);
    }, [tab, dismissPopover, onSimulateUnsimulatedAction, onActionSelect]);

    useEffect(() => {
        const container = containerRef.current;
        if (!svg || !container) return;
        applyActionOverviewPins(container, shown.pins, handlePinClick, handlePinDoubleClick, {
            selectedActionIds, rejectedActionIds, feedReveal,
            combinedPins: shown.combinedPins, unsimulatedPins: shown.unsimulatedPins,
            onUnsimulatedPinDoubleClick: handleUnsimulatedPinDoubleClick,
        });
        rescaleActionOverviewPins(container);
    }, [containerRef, svg, shown, handlePinClick, handlePinDoubleClick, handleUnsimulatedPinDoubleClick,
        selectedActionIds, rejectedActionIds, feedReveal]);

    // usePanZoom writes the viewBox directly: watch the attribute
    // (getScreenCTM forces a layout — one rescale per frame at most).
    useEffect(() => {
        const container = containerRef.current;
        const svgEl = container?.querySelector('svg');
        if (!visible || !container || !svgEl) return;
        let raf: number | null = null;
        const rescale = () => {
            rescaleAlso?.(container);
            rescaleActionOverviewPins(container);
        };
        const schedule = () => {
            if (raf !== null) return;
            raf = requestAnimationFrame(() => { raf = null; rescale(); });
        };
        rescale();
        const observer = new MutationObserver(schedule);
        observer.observe(svgEl, { attributes: true, attributeFilter: ['viewBox'] });
        return () => {
            observer.disconnect();
            if (raf !== null) cancelAnimationFrame(raf);
        };
    }, [containerRef, visible, svg, rescaleKey, shown, rescaleAlso]);

    return popover;
}

// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// The action card a single-clicked pin opens, floating next to it, on the
// Overflow Analysis & Actions tab's Geo view (the former Remedial action
// overview's popover).

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { interactionLogger } from '../utils/interactionLogger';
import { decidePopoverPlacement } from '../utils/popoverPlacement';

export interface PinPopoverAnchor {
    id: string;
    screenX: number;
    screenY: number;
    placeAbove: boolean;
    horizontalAlign: 'start' | 'center' | 'end';
}

export interface PinPopoverState {
    popoverPin: PinPopoverAnchor | null;
    /** The viewport of the window the pin was clicked in (a detached tab's popup, or the main window). */
    popoverViewport: { width: number; height: number } | null;
    popoverRef: RefObject<HTMLDivElement | null>;
    open: (actionId: string, screen: { x: number; y: number }) => void;
    /** Logged as `overview_popover_closed { reason }`. */
    close: (reason: string) => void;
    /** Without a log entry: the pin's own gesture took over (double-click, activation). */
    dismiss: () => void;
}

/**
 * Placed at click time above or below the pin (whichever side has more
 * room) and aligned so it is not clipped. Escape, a click outside it
 * (not on a pin) and its ✕ close it.
 */
export function usePinPopover(containerRef: RefObject<HTMLElement | null>): PinPopoverState {
    const [popoverPin, setPopoverPin] = useState<PinPopoverAnchor | null>(null);
    const [popoverViewport, setPopoverViewport] = useState<{ width: number; height: number } | null>(null);
    const popoverRef = useRef<HTMLDivElement | null>(null);

    const open = useCallback((actionId: string, screen: { x: number; y: number }) => {
        // A detached tab's pins live in its popup: place against that window.
        const ownerWin = containerRef.current?.ownerDocument?.defaultView ?? null;
        const viewport = ownerWin ? { width: ownerWin.innerWidth, height: ownerWin.innerHeight } : undefined;
        setPopoverPin({ id: actionId, screenX: screen.x, screenY: screen.y, ...decidePopoverPlacement(screen.x, screen.y, viewport) });
        setPopoverViewport(viewport ?? null);
    }, [containerRef]);

    const dismiss = useCallback(() => {
        setPopoverPin(null);
        setPopoverViewport(null);
    }, []);

    const close = useCallback((reason: string) => {
        interactionLogger.record('overview_popover_closed', { reason });
        dismiss();
    }, [dismiss]);

    useEffect(() => {
        if (!popoverPin) return;
        const doc = containerRef.current?.ownerDocument ?? document;
        const onDocMouseDown = (e: MouseEvent) => {
            const target = e.target as Node | null;
            if (popoverRef.current && target && popoverRef.current.contains(target)) return;
            if (target instanceof Element && target.closest('.nad-action-overview-pin')) return;
            close('outside_click');
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') close('escape');
        };
        doc.addEventListener('mousedown', onDocMouseDown);
        doc.addEventListener('keydown', onKey);
        return () => {
            doc.removeEventListener('mousedown', onDocMouseDown);
            doc.removeEventListener('keydown', onKey);
        };
    }, [popoverPin, close, containerRef]);

    return { popoverPin, popoverViewport, popoverRef, open, close, dismiss };
}

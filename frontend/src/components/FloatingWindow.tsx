// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useDetachedWindow } from '../hooks/useDetachedWindow';
import { useFramePlaceLog } from '../hooks/useFramePlaceLog';
import { useKeptState } from '../hooks/useKeptState';
import {
    FLOATING_Z,
    FRONT_FLOATING_Z,
    bringToFront,
    frontWindow,
    setDiagramOccluder,
    subscribeOcclusion,
} from '../utils/diagramOcclusion';
import { freeAreaBesideApp, hasOtherScreen, knownOtherScreen, readOtherScreen, tablesBesideApp } from '../utils/screens';
import DetachableTabHost from './DetachableTabHost';

/** What the window's content takes from its frame. */
export interface FloatingShell {
    /** In a window of its own (the frame then stays empty, hidden). */
    detached: boolean;
    /** Spread on the content's title bar: it moves the floating window. */
    dragHandleProps: {
        onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
        onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
        onPointerUp: () => void;
        onPointerCancel: () => void;
        title?: string;
        style: React.CSSProperties;
    };
    /** ⧉ Own window / ⇲ Back into the app. */
    toggleWindow: () => void;
}

interface FloatingWindowProps {
    open: boolean;
    /** Unique: the popup window's name, and this window's in the front order. */
    name: string;
    /** The title of its own window. */
    title: string;
    testId: string;
    labelledBy?: string;
    onClose: () => void;
    /** It moved into a window of its own (`auto`: as it opened, beside the
     *  app — the free part of its screen, else the other screen) or back
     *  into the app. */
    onWindowChange?: (detached: boolean, auto: boolean) => void;
    /** Under which name the log says its place at a study load, which it outlives. */
    keptAs?: string;
    children: (shell: FloatingShell) => React.ReactNode;
}

/** The floating window's place and size (CSS px) — its size only at
 *  first: the operator resizes it from its corner. */
interface Geometry { x: number; y: number; w: number; h: number }

/** Over the network visualisation — its whole height, under the tab bar —
 *  the action feed in sight beside it. */
const defaultGeometry = (): Geometry => {
    const viz = document.querySelector('[data-testid="visualization-content"]')?.getBoundingClientRect();
    if (viz && viz.width > 200 && viz.height > 200) {
        return { x: Math.round(viz.left) + 6, y: Math.round(viz.top) + 6, w: Math.round(viz.width) - 12, h: Math.round(viz.height) - 12 };
    }
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const x = Math.round(vw * 0.25) + 12;
    return { x, y: 12, w: Math.max(480, vw - x - 12), h: Math.max(260, vh - 24) };
};

/** Some of the title bar always stays on screen, to drag it back. */
const clampPlace = (x: number, y: number, w: number): { x: number; y: number } => ({
    x: Math.min(Math.max(x, 120 - w), (window.innerWidth || 1280) - 120),
    y: Math.min(Math.max(y, 0), (window.innerHeight || 800) - 40),
});

const isControl = (el: EventTarget | null): boolean =>
    el instanceof Element && !!el.closest('button, input, select, label, a, [role="listbox"]');

/**
 * A table window: floating over the network visualisation — its whole
 * height at first, moved by its content's title bar, resized from its
 * corner, never modal — or in a browser window of its own, where it opens
 * at once, the operator keeping the Settings' *Tables beside the app*: in
 * the part of the app's screen its window leaves free (a large screen, the
 * app not maximised), else on another screen when there is one. The content is
 * mounted once and moved between the two (`DetachableTabHost`), never
 * re-read; closing its own window closes it.
 *
 * While it floats, the diagrams' zoom keeps clear of it
 * (`utils/diagramOcclusion`), and it comes in front of the other floating
 * windows (and the SLD overlay) when touched.
 */
const FloatingWindow: React.FC<FloatingWindowProps> = ({
    open, name, title, testId, labelledBy, onClose, onWindowChange, keptAs, children,
}) => {
    const [geometry, setGeometry] = useKeptState<Geometry | null>(keptAs, null);
    // Each opening where the last one was left; the first over the visualisation.
    if (open && geometry == null) setGeometry(defaultGeometry());

    const popup = useDetachedWindow({ name, title, onClosedByUser: onClose });
    const detached = popup.mountNode != null;
    const { attach, detach, place } = popup;
    const onWindowChangeRef = useRef(onWindowChange);
    useLayoutEffect(() => { onWindowChangeRef.current = onWindowChange; });

    // Opening, the operator keeping the tables beside the app: its own
    // window, straight from the click that opened it — in the free part of
    // the app's screen when its window leaves one, else on another screen
    // (placed when the screen is known, or once the browser has told).
    const wasOpen = useRef(false);
    useEffect(() => {
        const opening = open && !wasOpen.current;
        wasOpen.current = open;
        if (!open) {
            attach();
            return;
        }
        if (!opening || !tablesBesideApp()) return;
        const free = freeAreaBesideApp();
        if (free) {
            if (detach(free)) onWindowChangeRef.current?.(true, true);
            return;
        }
        if (!hasOtherScreen()) return;
        const area = knownOtherScreen();
        if (!detach(area)) return;
        onWindowChangeRef.current?.(true, true);
        if (!area) void readOtherScreen().then(read => { if (read) place(read); });
    }, [open, attach, detach, place]);

    const isFront = useSyncExternalStore(subscribeOcclusion, () => frontWindow() === name);
    const frameRef = useRef<HTMLDivElement>(null);
    // A drag under way: the grip's offset in the frame, the frame's width.
    const [drag, setDrag] = useState<{ dx: number; dy: number; w: number } | null>(null);

    // While it floats: the zoom keeps clear of it; opening, it comes in front.
    useLayoutEffect(() => {
        const frame = frameRef.current;
        if (!open || detached || !frame) {
            setDiagramOccluder(name, null);
            return;
        }
        const publish = () => {
            const r = frame.getBoundingClientRect();
            setDiagramOccluder(name, { left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        };
        publish();
        bringToFront(name);
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
        observer?.observe(frame);
        return () => {
            observer?.disconnect();
            setDiagramOccluder(name, null);
        };
    }, [open, detached, geometry, name]);
    useFramePlaceLog(frameRef, open && !detached, geometry, geometry);

    if (!open || geometry == null) return null;

    const shell: FloatingShell = {
        detached,
        dragHandleProps: {
            onPointerDown: e => {
                if (detached || e.button !== 0 || isControl(e.target)) return;
                // Its width as the operator left it (resized from its corner).
                const width = e.currentTarget.closest('.floating-window')?.getBoundingClientRect().width;
                setDrag({ dx: e.clientX - geometry.x, dy: e.clientY - geometry.y, w: width || geometry.w });
                e.currentTarget.setPointerCapture?.(e.pointerId);
            },
            onPointerMove: e => {
                if (!drag) return;
                const at = clampPlace(e.clientX - drag.dx, e.clientY - drag.dy, drag.w);
                setGeometry(g => (g ? { ...g, ...at } : g));
            },
            onPointerUp: () => setDrag(null),
            onPointerCancel: () => setDrag(null),
            title: detached ? undefined : 'Drag to move it; its bottom-right corner resizes it',
            style: { cursor: detached ? 'default' : 'move', userSelect: 'none' },
        },
        toggleWindow: () => {
            if (detached) {
                attach();
                onWindowChange?.(false, false);
            } else if (detach()) {
                onWindowChange?.(true, false);
            }
        },
    };

    return (
        <div
            ref={frameRef}
            data-testid={testId}
            data-detached={detached ? 'true' : 'false'}
            role="dialog"
            aria-modal={false}
            aria-labelledby={labelledBy}
            className="floating-window"
            // Touched, it comes in front of the other floating windows.
            onPointerDownCapture={() => bringToFront(name)}
            style={{
                left: geometry.x, top: geometry.y, width: geometry.w, height: geometry.h,
                zIndex: isFront ? FRONT_FLOATING_Z : FLOATING_Z,
                // In its own window the frame stays mounted, empty: the
                // content is never remounted.
                display: detached ? 'none' : 'flex',
            }}
        >
            <DetachableTabHost detachedMountNode={popup.mountNode} homeStyle={{ flex: 1, position: 'relative', minHeight: 0 }}>
                {children(shell)}
            </DetachableTabHost>
        </div>
    );
};

export default FloatingWindow;

/** The title bar's ⧉ / ⇲ button, alike in every table window. */
export const WindowToggleButton: React.FC<{ shell: FloatingShell; testId: string; style?: React.CSSProperties }> = ({ shell, testId, style }) => (
    <button
        type="button"
        data-testid={testId}
        className="floating-window__toggle"
        onClick={shell.toggleWindow}
        title={shell.detached
            ? 'Bring it back into the app, floating over the diagrams'
            : 'Open it in a window of its own — beside the app, or on another screen'}
        aria-label={shell.detached ? 'Bring it back into the app' : 'Open it in its own window'}
        style={style}
    >
        {shell.detached ? '⇲ Back into the app' : '⧉ Own window'}
    </button>
);

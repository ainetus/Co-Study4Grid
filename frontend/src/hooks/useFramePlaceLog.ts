// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { recordFramePlace } from '../utils/screenLog';

/**
 * Log where the operator puts a window floating in the page (a table
 * window, the SLD overlay). `place` is its state: it changes as they drag
 * it. They resize it from its corner, which the browser does through the
 * frame's own style: no longer the `size` it was rendered with.
 */
export function useFramePlaceLog(
    frameRef: RefObject<HTMLElement | null>,
    shown: boolean,
    place: { x: number; y: number } | null,
    size: { w: number; h: number } | null,
): void {
    // The first place is the app's own choice.
    const last = useRef(place);
    useLayoutEffect(() => {
        const was = last.current;
        last.current = place;
        if (!was || !place || (was.x === place.x && was.y === place.y)) return;
        if (shown && frameRef.current) recordFramePlace(frameRef.current);
    }, [frameRef, shown, place]);

    const w = size?.w;
    const h = size?.h;
    useLayoutEffect(() => {
        const frame = frameRef.current;
        if (!shown || !frame || w === undefined || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => {
            if (frame.style.width !== `${w}px` || frame.style.height !== `${h}px`) recordFramePlace(frame);
        });
        observer.observe(frame);
        return () => observer.disconnect();
    }, [frameRef, shown, w, h]);
}

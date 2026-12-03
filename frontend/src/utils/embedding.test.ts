// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { describe, it, expect, beforeEach } from 'vitest';
import {
    isInCrossOriginFrame,
    notifyDetachNeedsOwnTab,
    ownTabUrl,
    EMBEDDED_DETACH_MESSAGE,
    OWN_TAB_LINK_LABEL,
} from './embedding';
import { notifications } from './notifications';

/** A window whose `top` is another frame; `readable` = same origin. */
function framedWindow(readable: boolean): Window {
    const top = readable
        ? { location: { href: 'https://same.example/' } }
        : { get location(): Location { throw new DOMException('Blocked', 'SecurityError'); } };
    const win = { top } as unknown as Window & { self: Window };
    win.self = win;
    return win;
}

describe('isInCrossOriginFrame', () => {
    it('is false at the top level', () => {
        expect(isInCrossOriginFrame(window)).toBe(false);
    });

    it('is true in a frame of a page from another origin', () => {
        expect(isInCrossOriginFrame(framedWindow(false))).toBe(true);
    });

    it('is false in a frame of a page from the same origin', () => {
        expect(isInCrossOriginFrame(framedWindow(true))).toBe(false);
    });

    it('is true when even the top window cannot be read', () => {
        const win = {
            get top(): Window { throw new DOMException('Blocked', 'SecurityError'); },
        } as unknown as Window & { self: Window };
        win.self = win;
        expect(isInCrossOriginFrame(win)).toBe(true);
    });
});

describe('notifyDetachNeedsOwnTab', () => {
    beforeEach(() => { notifications.clear(); });

    it('raises an error toast that links to the app in its own tab', () => {
        notifyDetachNeedsOwnTab();
        const [item] = notifications.getSnapshot();
        expect(item.severity).toBe('error');
        expect(item.message).toBe(EMBEDDED_DETACH_MESSAGE);
        expect(item.link).toEqual({ label: OWN_TAB_LINK_LABEL, href: ownTabUrl() });
        expect(item.link?.href).toBe(window.location.href);
    });
});

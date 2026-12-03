// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// Where the app runs, and what that forbids. The Hugging Face Space page
// (huggingface.co/spaces/…) embeds the app in an iframe served from another
// site (<owner>-<space>.hf.space) and sends `Cross-Origin-Opener-Policy:
// same-origin`. Under that policy the browser opens every window a
// cross-origin frame asks for WITHOUT an opener: `window.open` returns null
// and the app can never reach the window — so a tab cannot be detached there,
// whatever the site's popup permission. Opened in a tab of its own (the
// hf.space URL), the app is top-level and detaching works.

import { notifications } from './notifications';

/** True when the app runs in a frame of a page from another origin. */
export function isInCrossOriginFrame(win: Window = window): boolean {
    try {
        if (win.self === win.top) return false;
        // A cross-origin parent's location cannot be read.
        void win.top?.location.href;
        return false;
    } catch {
        return true;
    }
}

/** The app's own address, to open it outside the frame. */
export function ownTabUrl(win: Window = window): string {
    return win.location.href;
}

export const OWN_TAB_LINK_LABEL = 'Open the app in its own tab ↗';

export const EMBEDDED_DETACH_MESSAGE =
    'Tabs cannot be detached while the app is embedded in another site\'s page '
    + '(here, the Hugging Face Space page): the browser cuts the windows the app '
    + 'opens off from it. Open the app in its own tab to detach tabs.';

/** Explain why a detach cannot work here, with the way out. */
export function notifyDetachNeedsOwnTab(): number {
    return notifications.notify('error', EMBEDDED_DETACH_MESSAGE, {
        link: { label: OWN_TAB_LINK_LABEL, href: ownTabUrl() },
    });
}

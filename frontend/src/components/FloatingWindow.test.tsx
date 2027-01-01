// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FloatingWindow from './FloatingWindow';
import { setTablesBesideApp } from '../utils/screens';
import { getDiagramOccluder } from '../utils/diagramOcclusion';

const fakePopup = () => {
    const doc = document.implementation.createHTMLDocument('popup');
    return { document: doc, screen: window.screen, closed: false, close: vi.fn(), focus: vi.fn(), addEventListener: vi.fn(), moveTo: vi.fn(), resizeTo: vi.fn() };
};

const setExtended = (value: boolean | undefined) =>
    Object.defineProperty(window.screen, 'isExtended', { value, configurable: true });

const Win = ({ open = true, onWindowChange = vi.fn() }: { open?: boolean; onWindowChange?: (d: boolean, a: boolean) => void }) => (
    <FloatingWindow open={open} name="test_window" title="Test" testId="test-window" onClose={vi.fn()} onWindowChange={onWindowChange}>
        {shell => (
            <div data-testid="test-content">
                <div data-testid="test-titlebar" {...shell.dragHandleProps}>Title</div>
                {shell.detached ? 'detached' : 'floating'}
            </div>
        )}
    </FloatingWindow>
);

describe('FloatingWindow', () => {
    let viz: HTMLElement;
    beforeEach(() => {
        viz = document.createElement('div');
        viz.setAttribute('data-testid', 'visualization-content');
        viz.getBoundingClientRect = () => ({ left: 400, top: 110, right: 1580, bottom: 825, width: 1180, height: 715, x: 400, y: 110, toJSON: () => ({}) });
        document.body.appendChild(viz);
        setTablesBesideApp(true);
    });
    afterEach(() => {
        viz.remove();
        setExtended(undefined);
        vi.restoreAllMocks();
    });

    it('opens over the network visualisation, its whole height, and keeps the zoom clear of it', () => {
        render(<Win />);
        const frame = screen.getByTestId('test-window');
        expect([frame.style.left, frame.style.top, frame.style.width, frame.style.height]).toEqual(['406px', '116px', '1168px', '703px']);
        expect(frame.style.display).toBe('flex');
        expect(screen.getByTestId('test-content').textContent).toContain('floating');
        expect(getDiagramOccluder()).not.toBeNull();
    });

    it('floats on a single screen even with the setting on', () => {
        const open = vi.spyOn(window, 'open');
        setExtended(false);
        render(<Win />);
        expect(open).not.toHaveBeenCalled();
        expect(screen.getByTestId('test-window').style.display).toBe('flex');
    });

    it('opens in its own window on the other screen when there is one, placed once the screen is known', async () => {
        setExtended(true);
        const popup = fakePopup();
        const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
        const other = { availLeft: 1920, availTop: 0, availWidth: 1680, availHeight: 1010, left: 1920, top: 0 };
        const current = { availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1040, left: 0, top: 0 };
        Object.assign(window, { getScreenDetails: vi.fn(async () => ({ screens: [current, other], currentScreen: current })) });
        const onWindowChange = vi.fn();
        render(<Win onWindowChange={onWindowChange} />);
        expect(open).toHaveBeenCalledWith('', 'test_window', expect.stringContaining('popup=yes'));
        expect(onWindowChange).toHaveBeenCalledWith(true, true);
        expect(popup.document.querySelector('[data-testid="test-content"]')?.textContent).toContain('detached');
        expect(screen.getByTestId('test-window').style.display).toBe('none');
        await waitFor(() => expect(popup.moveTo).toHaveBeenCalledWith(1920, 0));
        expect(popup.resizeTo).toHaveBeenCalledWith(1680, 1010);
        // The floating frame covers nothing while the content is elsewhere.
        expect(getDiagramOccluder()).toBeNull();
        Reflect.deleteProperty(window, 'getScreenDetails');
    });

    it('opens in the free part of the app\'s screen first — a large screen, the app not maximised — even with another screen', () => {
        setExtended(true);
        for (const [key, value] of Object.entries({ availLeft: 0, availTop: 0, availWidth: 3840, availHeight: 2110 })) {
            Object.defineProperty(window.screen, key, { value, configurable: true });
        }
        for (const [key, value] of Object.entries({ screenX: 0, screenY: 0, outerWidth: 2200, outerHeight: 2110 })) {
            Object.defineProperty(window, key, { value, configurable: true });
        }
        const getScreenDetails = vi.fn();
        Object.assign(window, { getScreenDetails });
        const open = vi.spyOn(window, 'open').mockReturnValue(fakePopup() as unknown as Window);
        const onWindowChange = vi.fn();
        render(<Win onWindowChange={onWindowChange} />);
        expect(open).toHaveBeenCalledWith('', 'test_window', expect.stringContaining('left=2200,top=0,width=1640,height=2110'));
        expect(onWindowChange).toHaveBeenCalledWith(true, true);
        // No question to the browser about the screens: it stays on this one.
        expect(getScreenDetails).not.toHaveBeenCalled();
        Object.defineProperty(window.screen, 'availWidth', { value: 0, configurable: true });
        Reflect.deleteProperty(window, 'getScreenDetails');
    });

    it('stays on this screen with the setting off', () => {
        setExtended(true);
        setTablesBesideApp(false);
        const open = vi.spyOn(window, 'open');
        render(<Win />);
        expect(open).not.toHaveBeenCalled();
        expect(screen.getByTestId('test-window').style.display).toBe('flex');
    });

    it('reopens where it was left, and closes its own window when closed', () => {
        const { rerender } = render(<Win />);
        const bar = screen.getByTestId('test-titlebar');
        act(() => {
            bar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 500, clientY: 130 }));
        });
        act(() => {
            bar.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 450, clientY: 200 }));
        });
        act(() => { bar.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); });
        expect(screen.getByTestId('test-window').style.left).toBe('356px');
        rerender(<Win open={false} />);
        expect(screen.queryByTestId('test-window')).toBeNull();
        rerender(<Win open />);
        expect(screen.getByTestId('test-window').style.left).toBe('356px');
    });
});

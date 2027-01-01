// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface.

// The time of a replay. Runs in every window of the app before its scripts:
// they all read one clock — the interaction log's — which only `advance`
// moves. Whatever waits (a toast, the game's countdown, a click told from a
// double-click, a view that settles) then happens where it did in the
// session, however long the server takes to calculate again.
//
// `advance` runs the timers due one by one and lets the page work between
// two: React renders from a MessageChannel, which goes on by itself, as do
// the requests. Each request says its rank among those of its kind, the one
// `serverAnswers.ts` gives its answer in the log.
//
// GIVEN: { start (ms), extended: whether the desktop has another screen,
//   places: { [window]: its place, as the log's `window_placed` tells it } }
((GIVEN) => {
    // One function, as its source is installed again in the windows the app opens.
    function install(given) {
        if (window.__replay) return;

        const FRAME_MS = 16;
        const nativeTimeout = window.setTimeout.bind(window);
        const nativeClear = window.clearTimeout.bind(window);
        const nativeFrame = window.requestAnimationFrame.bind(window);
        const NativeChannel = window.MessageChannel;

        function makeReplay() {
            let now = given.start;
            let ids = 0;
            let order = 0;
            /** How deep in timers set by timers the running one is. */
            let depth = 0;
            /** What the page did so far: timers run, messages handled. And the messages still on their way. */
            let done = 0;
            let onTheWay = 0;
            /** When it was last on screen, and what it had done then. */
            let shown = { at: now, done };
            const timers = new Map();
            /** When each thing that moves by itself was first on screen. */
            const begun = new WeakMap();

            /** What glides, glows or blinks by itself, in every window and its frames, and how long it has been. */
            const moving = () => replay.windows.filter(({ win }) => !win.closed)
                .flatMap(({ win: { document } }) => [document, ...Array.from(document.querySelectorAll('iframe'), frame => frame.contentDocument)])
                .flatMap(page => page?.getAnimations() ?? [])
                .filter(({ effect, playState }) => effect && playState !== 'finished')
                .map(animation => {
                    if (!begun.has(animation)) begun.set(animation, Math.max(now, replay.drawnAt));
                    const age = Math.max(0, now - begun.get(animation));
                    return { animation, end: animation.effect.getComputedTiming().endTime, age };
                });
            /** Each where the clock has it; `endless` ones too when asked: on a large network, they cost a long repaint. */
            const pose = endless => {
                for (const { animation, end, age } of moving()) {
                    if (age >= end) {
                        animation.finish();
                    } else {
                        animation.pause();
                        if (endless || Number.isFinite(end)) animation.currentTime = age;
                    }
                }
            };

            /** The tasks the page posted to itself so far: rendered, handled. */
            const handedOver = async () => {
                for (let i = 0; i === 0 || (onTheWay > 0 && i < 200); i++) {
                    await new Promise(resolve => {
                        const { port1, port2 } = new NativeChannel();
                        port1.onmessage = () => { port1.close(); nativeTimeout(resolve, 0); };
                        port2.postMessage(null);
                    });
                }
            };
            /** Laid out and observed (ResizeObserver, scroll events) in every window, until nothing moves any more. */
            const settled = async () => {
                for (let round = 0; round < 20; round++) {
                    const before = done;
                    replay.windows = replay.windows.filter(({ win }) => !win.closed);
                    await Promise.all(replay.windows.map(({ painted }) => painted()));
                    await handedOver();
                    if (done === before) break;
                }
                pose(false);
                shown = { at: now, done };
            };
            const dueBy = to => {
                let first = null;
                for (const timer of timers.values()) {
                    if (timer.due > to) continue;
                    if (!first || timer.due < first.due || (timer.due === first.due && timer.order < first.order)) first = timer;
                }
                return first;
            };
            const run = timer => {
                now = Math.max(now, timer.due);
                if (timer.every === undefined) {
                    timers.delete(timer.id);
                } else {
                    timer.due = now + Math.max(timer.every, 4);
                    timer.order = ++order;
                }
                done++;
                depth = timer.depth;
                try { timer.run(); } catch (error) { reportError(error); }
                depth = 0;
            };
            const replay = {
                windows: [],
                /** What `performance.now` adds to the clock, which reads whole ms. */
                nudge: 0,
                extended: given.extended, places: given.places,
                /** When what the page does now was on the operator's screen: nothing moved there before. */
                drawnAt: now,
                now: () => now,
                worked: () => done,
                /** Whether the screen changes with nothing done. */
                moves: () => moving().some(({ end, age }) => age < end),
                pose: () => pose(true),
                /** The page works until `to` on the answer it is about to get: the clock goes there once it has noted it. */
                worksUntil(to) {
                    const logger = window.__interactionLogger;
                    delete logger.recordCompletion;
                    if (to === null) return;
                    logger.recordCompletion = function (type, ...rest) {
                        Object.getPrototypeOf(logger).recordCompletion.call(this, type, ...rest);
                        if (type === 'server_answered') {
                            delete logger.recordCompletion;
                            now = Math.max(now, to);
                        }
                    };
                },
                /** The windows on the desktop, by name. */
                openNames: () => replay.windows.filter(({ win }) => !win.closed).map(({ win }) => win.name || 'main'),
                sent: () => { onTheWay++; },
                handled: () => { onTheWay = Math.max(0, onTheWay - 1); done++; },
                add(win, delay, callback, every) {
                    const id = ++ids;
                    // As a browser: timers set by timers end up 4 ms apart.
                    const wait = Math.max(Number(delay) || 0, depth >= 5 ? 4 : 0);
                    timers.set(id, { id, win, run: callback, every, depth: depth + 1, due: now + wait, order: ++order });
                    return id;
                },
                clear(id) { timers.delete(id); },
                /** The timers of a window, or a frame, gone with its document. */
                forget(win) { for (const timer of [...timers.values()]) if (timer.win === win) timers.delete(timer.id); },
                /** Go to `to`, whatever is due on the way done in its time. */
                async advance(to) {
                    await handedOver();
                    for (let timer = dueBy(to); timer; timer = dueBy(to)) {
                        if (timer.win.closed) { timers.delete(timer.id); continue; }
                        // What changed was on screen before the time that has now passed.
                        if (timer.due - shown.at >= FRAME_MS && done !== shown.done) await settled();
                        run(timer);
                        await handedOver();
                    }
                    now = Math.max(now, to);
                    await settled();
                    return done;
                },
            };
            return replay;
        }

        const inherited = () => {
            for (const other of [() => window.opener, () => window.parent]) {
                try {
                    const win = other();
                    if (win && win !== window && win.__replay) return win.__replay;
                } catch { /* another site's window */ }
            }
            return null;
        };
        const replay = inherited() ?? makeReplay();
        window.__replay = replay;
        const inFrame = window.parent !== window;

        // ----- Timers and dates
        const born = replay.now();
        const elapsed = () => replay.now() - born + replay.nudge;
        const callback = (run, args) => (typeof run === 'function' ? () => run.apply(window, args) : () => window.eval(String(run)));
        window.setTimeout = (run, delay, ...args) => replay.add(window, delay, callback(run, args));
        window.setInterval = (run, delay, ...args) => replay.add(window, delay, callback(run, args), Number(delay) || 0);
        window.requestAnimationFrame = run => replay.add(window, FRAME_MS, () => run(elapsed()));
        window.requestIdleCallback = run => replay.add(window, 1, () => run({ didTimeout: false, timeRemaining: () => 50 }));
        for (const name of ['clearTimeout', 'clearInterval', 'cancelAnimationFrame', 'cancelIdleCallback']) {
            window[name] = id => replay.clear(id);
        }
        window.addEventListener('pagehide', () => replay.forget(window));

        const NativeDate = window.Date;
        window.Date = new Proxy(NativeDate, {
            construct: (target, args, made) => Reflect.construct(target, args.length ? args : [Math.floor(replay.now())], made),
            apply: () => new NativeDate(Math.floor(replay.now())).toString(),
            get: (target, name) => (name === 'now' ? () => Math.floor(replay.now()) : Reflect.get(target, name)),
        });
        Object.defineProperty(window.performance, 'now', { value: elapsed, configurable: true });
        Object.defineProperty(window.Event.prototype, 'timeStamp', { get: elapsed, configurable: true });

        // ----- What the page does between two timers
        const { postMessage } = window.MessagePort.prototype;
        window.MessageChannel = function () {
            const channel = new NativeChannel();
            for (const port of [channel.port1, channel.port2]) {
                port.postMessage = (...args) => { replay.sent(); postMessage.apply(port, args); };
                port.addEventListener('message', replay.handled);
            }
            return channel;
        };
        window.addEventListener('message', () => { replay.sent(); replay.handled(); }, true);
        // No scroll that takes its time: the browser would play it on its own clock.
        for (const [target, names] of [[window.Element.prototype, ['scrollIntoView', 'scrollTo', 'scrollBy']], [window, ['scrollTo', 'scrollBy']]]) {
            for (const name of names) {
                const native = target[name];
                target[name] = function (...args) {
                    const [first] = args;
                    if (first && typeof first === 'object') args[0] = { ...first, behavior: 'instant' };
                    return native.apply(this, args);
                };
            }
        }

        if (inFrame) return;
        replay.windows.push({
            win: window,
            // Two frames — or none, in a window the browser does not draw.
            painted: () => new Promise(resolve => {
                const late = nativeTimeout(resolve, 200);
                nativeFrame(() => nativeFrame(() => { nativeClear(late); resolve(); }));
            }),
        });

        // ----- The window on the operator's desktop
        const getters = (target, values) => {
            for (const [name, get] of Object.entries(values)) Object.defineProperty(target, name, { get, configurable: true });
        };
        const place = () => replay.places[window.name || 'main'] ?? { x: 0, y: 0, frame_width: 0, frame_height: 0 };
        getters(window, {
            screenX: () => place().x, screenY: () => place().y, screenLeft: () => place().x, screenTop: () => place().y,
            outerWidth: () => window.innerWidth + place().frame_width, outerHeight: () => window.innerHeight + place().frame_height,
        });
        const screenOf = () => place().screen ?? replay.places.main.screen;
        getters(window.screen, {
            availLeft: () => screenOf().x, availTop: () => screenOf().y,
            availWidth: () => screenOf().width, availHeight: () => screenOf().height,
            isExtended: () => replay.extended,
        });
        // Where the browser put the window is in the log: nothing to ask nor to move.
        window.getScreenDetails = () => Promise.reject(new Error('a replay'));
        const nativeOpen = window.open.bind(window);
        window.open = (url, name, features) => {
            const at = replay.places[name];
            const opened = nativeOpen(url, name, at ? `popup=yes,width=${at.width},height=${at.height}` : features);
            // At once: the app writes its page and sets its timers from here.
            if (opened && !opened.__replay) opened.eval(`(${install})(null)`);
            return opened;
        };

        if (window.opener) return;

        // ----- The rank of each request (utils/serverAnswers.ts)
        let countedScope;
        const counts = new Map();
        const rankOf = (method, url) => {
            const scope = window.__interactionLogger?.scope;
            if (scope !== countedScope) {
                countedScope = scope;
                counts.clear();
            }
            const kind = `${method} ${url.pathname}`;
            const n = (counts.get(kind) ?? 0) + 1;
            counts.set(kind, n);
            return String(n);
        };
        // An answer waits for its time: under one name, the browser would hold
        // back the seventh request until one of the six before it is answered.
        const NAMES = 40;
        let sent = 0;
        const spread = url => {
            const to = new URL(url, window.location.href);
            if (to.origin === window.location.origin && to.pathname.startsWith('/api/')) {
                to.hostname = `r${sent++ % NAMES}.${window.location.hostname}`;
            }
            return to;
        };
        const { open, send } = window.XMLHttpRequest.prototype;
        window.XMLHttpRequest.prototype.open = function (method, url, ...rest) {
            this.__replay = { method: method.toUpperCase(), url: spread(url) };
            return open.call(this, method, this.__replay.url.href, ...rest);
        };
        window.XMLHttpRequest.prototype.send = function (body) {
            const { method, url } = this.__replay;
            this.setRequestHeader('x-replay-n', rankOf(method, url));
            return send.call(this, body);
        };
        const nativeFetch = window.fetch.bind(window);
        window.fetch = (input, init = {}) => {
            const url = spread(typeof input === 'string' ? input : input.url);
            const headers = new Headers(init.headers);
            headers.set('x-replay-n', rankOf((init.method ?? 'GET').toUpperCase(), url));
            return nativeFetch(url.href, { ...init, headers });
        };
    }
    install(GIVEN);
})(__GIVEN__);

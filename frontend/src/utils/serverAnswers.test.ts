// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { interactionLogger } from './interactionLogger';
import { failureOf, recordAnswerShown, recordStreamPart, withLoggedAnswers } from './serverAnswers';

const answers = () => interactionLogger.getLog().filter(e => e.type === 'server_answered').map(e => e.details);

const calls = {
    getDiagram: vi.fn(async (id: string) => `svg of ${id}`),
    runStep2: vi.fn(async () => 'stream'),
    getModels: vi.fn(async () => ['expert']),
};
const api = withLoggedAnswers(calls, { getDiagram: 'network-diagram', runStep2: 'run-analysis-step2' }, new Set(['run-analysis-step2']));

describe('serverAnswers', () => {
    beforeEach(() => {
        interactionLogger.clear();
        vi.clearAllMocks();
    });

    it('logs each answer, numbered within its request, and passes it on', async () => {
        await expect(api.getDiagram('A')).resolves.toBe('svg of A');
        await api.getDiagram('B');
        expect(calls.getDiagram).toHaveBeenLastCalledWith('B');
        expect(answers()).toEqual([
            { request: 'network-diagram', n: 1, ok: true },
            { request: 'network-diagram', n: 2, ok: true },
        ]);
    });

    it('numbers the requests as they are sent: an answer that overtakes another tells which it is', async () => {
        let first: (diagram: string) => void = () => {};
        calls.getDiagram.mockImplementationOnce(() => new Promise<string>(resolve => { first = resolve; }));
        const slow = api.getDiagram('A');
        await api.getDiagram('B');
        first('late');
        await slow;
        expect(answers().map(d => d.n)).toEqual([2, 1]);
    });

    it('logs a failure with its status, and one with none', async () => {
        calls.getDiagram.mockRejectedValueOnce({ response: { status: 409 } });
        await expect(api.getDiagram('A')).rejects.toEqual({ response: { status: 409 } });
        calls.getDiagram.mockRejectedValueOnce(new Error('Network Error'));
        await expect(api.getDiagram('A')).rejects.toThrow('Network Error');
        expect(answers()).toEqual([
            { request: 'network-diagram', n: 1, ok: false, status: 409, detail: 'Request failed' },
            { request: 'network-diagram', n: 2, ok: false, status: null, detail: 'Network Error' },
        ]);
    });

    it('logs what a failure read: the backend\'s code and message', async () => {
        const failure = { response: { status: 404, data: { code: 'ACTION_RESULT_UNAVAILABLE', detail: 'No result.' } } };
        calls.getDiagram.mockRejectedValueOnce(failure);
        await expect(api.getDiagram('A')).rejects.toBe(failure);
        expect(answers()).toEqual([
            { request: 'network-diagram', n: 1, ok: false, status: 404, code: 'ACTION_RESULT_UNAVAILABLE', detail: 'No result.' },
        ]);
    });

    it('says nothing of a request the app gave up, nor of a call it is not asked to log', async () => {
        calls.getDiagram.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'AbortError' }));
        await expect(api.getDiagram('A')).rejects.toThrow('x');
        calls.getDiagram.mockRejectedValueOnce({ code: 'ERR_CANCELED' });
        await expect(api.getDiagram('A')).rejects.toEqual({ code: 'ERR_CANCELED' });
        await api.getModels();
        expect(answers()).toEqual([]);
    });

    it('logs a stream part by part, not when it opens', async () => {
        await api.runStep2();
        expect(answers()).toEqual([]);
        recordStreamPart('run-analysis-step2', 'pdf');
        recordStreamPart('run-analysis-step2', 'action', 'disco_L1');
        expect(answers()).toEqual([
            { request: 'run-analysis-step2', n: 1, ok: true, part: 'pdf' },
            { request: 'run-analysis-step2', n: 1, ok: true, part: 'action', action_id: 'disco_L1' },
        ]);
    });

    it('drops the answer to a request of the study before: the log restarted, and its count', async () => {
        let answer: (diagram: string) => void = () => {};
        calls.getDiagram.mockImplementationOnce(() => new Promise<string>(resolve => { answer = resolve; }));
        const old = api.getDiagram('A');
        interactionLogger.startStudyScope();
        await api.getDiagram('B');
        answer('late');
        await old;
        expect(answers()).toEqual([{ request: 'network-diagram', n: 1, ok: true }]);
    });

    it('logs an answer its reader sorts out itself', () => {
        recordAnswerShown('context-map');
        recordAnswerShown('context-map');
        recordAnswerShown('context-map', failureOf(new Error('No network loaded')));
        expect(answers()).toEqual([
            { request: 'context-map', n: 1, ok: true },
            { request: 'context-map', n: 2, ok: true },
            { request: 'context-map', n: 3, ok: false, status: null, detail: 'No network loaded' },
        ]);
    });
});

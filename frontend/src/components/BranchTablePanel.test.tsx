// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { interactionLogger } from '../utils/interactionLogger';
import { DEFAULT_BRANCH_FILTERS, type BranchTableData, type BranchTableFilters, type BranchTableRow } from '../utils/branchTable';
import BranchTablePanel from './BranchTablePanel';

const getActionBranchTable = vi.fn();
vi.mock('../api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../api')>();
    return { ...actual, api: { ...actual.api, getActionBranchTable: (id: string) => getActionBranchTable(id) } };
});

const row = (id: string, patch: Partial<BranchTableRow> = {}): BranchTableRow => ({
    id, name: `${id} name`, kind: 'line',
    vl1: `${id}_A`, vl2: `${id}_B`, vl1_name: `${id} A`, vl2_name: `${id} B`,
    kv1: 400, kv2: 400, region1: 'Lyon', region2: 'Lyon', country1: 'FR', country2: 'FR',
    p_before: 100, p_after: 100, p_delta: 0,
    loading_before: 50, loading_after: 50, loading_delta: 0,
    status_before: 'closed', status_after: 'closed',
    ...patch,
});

const TABLE: BranchTableData = {
    action_id: 'act_1',
    contingency: ['CONT'],
    zone_mesh: 'region',
    countries: { FR: 'France', CH: 'Switzerland' },
    lf_converged: true,
    lf_status: 'CONVERGED',
    non_convergence: null,
    rows: [
        row('SMALL', { loading_delta: 1.5, p_delta: 4 }),
        row('BIG', { loading_before: 80, loading_after: 104, loading_delta: 24, p_before: 300, p_after: 390, p_delta: 90 }),
        row('DROP', { kv1: 225, kv2: 225, loading_delta: -12, p_before: -200, p_after: 60, p_delta: -260, region2: 'Marseille' }),
        row('XB', { kv1: 225, kv2: 225, country2: 'CH', region2: null, loading_delta: 3 }),
        row('CONT', { p_before: 0, p_after: 0, loading_before: 0, loading_after: 0, status_before: 'open', status_after: 'open' }),
        row('OPENED', { kind: 'transformer', kv2: 225, p_after: 0, loading_after: 0, loading_delta: -50, p_delta: -100, status_after: 'open' }),
    ],
};

const Harness = ({ actionId = 'act_1', onLocate = vi.fn(), onOpenSld = vi.fn(), onClose = vi.fn(), initial = DEFAULT_BRANCH_FILTERS }: {
    actionId?: string | null; onLocate?: (id: string) => void; onOpenSld?: (vl: string) => void; onClose?: () => void; initial?: BranchTableFilters;
}) => {
    const [filters, setFilters] = useState(initial);
    return (
        <BranchTablePanel actionId={actionId} displayName={id => (id === 'CONT' ? 'Contingency line' : id)}
            monitoringFactor={0.95} filters={filters} onFiltersChange={setFilters}
            onClose={onClose} onLocate={onLocate} onOpenSld={onOpenSld} />
    );
};

const rowIds = () => screen.getAllByTestId(/^branch-row-[A-Z0-9]+$/).map(el => el.getAttribute('data-testid')!.slice('branch-row-'.length));
const count = () => screen.getByTestId('branch-table-count').textContent;

/** Open a column's picker and tick values (the menu stays open between them). */
const pick = (column: string, ...labels: string[]) => {
    const picker = screen.getByTestId(`branch-table-filter-${column}`);
    const button = within(picker).getByRole('button');
    if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
    for (const label of labels) {
        fireEvent.click(within(within(picker).getByRole('option', { name: new RegExp(label) })).getByRole('checkbox'));
    }
    return button;
};

const renderReady = async (props: Parameters<typeof Harness>[0] = {}) => {
    const utils = render(<Harness {...props} />);
    await screen.findByTestId('branch-table');
    return utils;
};

describe('BranchTablePanel', () => {
    beforeEach(() => {
        interactionLogger.clear();
        getActionBranchTable.mockReset();
        getActionBranchTable.mockResolvedValue(TABLE);
    });
    afterEach(() => vi.useRealTimers());

    it('renders nothing while closed', () => {
        render(<Harness actionId={null} />);
        expect(screen.queryByTestId('branch-table-panel')).toBeNull();
        expect(getActionBranchTable).not.toHaveBeenCalled();
    });

    it('floats over the app without a backdrop, a dialog that is not modal', async () => {
        await renderReady();
        const panel = screen.getByTestId('branch-table-panel');
        expect(panel).toHaveClass('branch-table-panel');
        expect(panel.getAttribute('aria-modal')).toBe('false');
        expect(panel.style.left).not.toBe('');
        // Escape belongs to the app behind: the operator closes the table.
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.getByTestId('branch-table-panel')).toBeTruthy();
    });

    it('reads the action\'s table and lists the largest loading changes first', async () => {
        await renderReady();
        expect(getActionBranchTable).toHaveBeenCalledWith('act_1');
        expect(rowIds()).toEqual(['OPENED', 'BIG', 'DROP', 'XB', 'SMALL', 'CONT']);
        expect(count()).toBe('6 branches');
        expect(screen.getByTestId('branch-table-kinds').textContent).toBe('5 lines · 1 transformer');
        expect(screen.getByText(/N-1 \(Contingency line\) → after the action/)).toBeTruthy();
        expect(interactionLogger.getLog().map(e => [e.type, e.details])).toContainEqual(['branch_table_opened', { action_id: 'act_1' }]);
        expect(document.activeElement).toBe(screen.getByTestId('branch-table-filter-name'));
    });

    it('counts the rows the filters keep, by kind', async () => {
        await renderReady();
        fireEvent.change(screen.getByTestId('branch-table-threshold-loading_delta'), { target: { value: '10' } });
        expect(count()).toBe('3 of 6 branches');
        expect(screen.getByTestId('branch-table-count')).toHaveClass('is-filtered');
        expect(screen.getByTestId('branch-table-kinds').textContent).toBe('2 lines · 1 transformer');
    });

    it('shows each figure: flows by direction, a reversal, signed changes, loadings by severity, the kind', async () => {
        await renderReady();
        expect(screen.getByTestId('branch-row-DROP-p_before').textContent).toBe('←200.0');
        expect(screen.getByTestId('branch-row-DROP-p_after').textContent).toBe('⇄→60.0');
        expect(screen.getByTestId('branch-row-DROP-p_delta').textContent).toBe('−260.0');
        expect(screen.getByTestId('branch-row-BIG-loading_delta').textContent).toBe('+24.0');
        const overloaded = within(screen.getByTestId('branch-row-BIG-loading_after')).getByText('104.0%');
        expect(overloaded.style.fontWeight).toBe('700');
        expect(screen.getByTestId('branch-row-OPENED-kind').textContent).toBe('TR');
        expect(screen.getByTestId('branch-row-BIG-kind').textContent).toBe('Line');
        expect(screen.getByTestId('branch-row-OPENED').textContent).toContain('400/225');
        expect(screen.getByTestId('branch-row-OPENED').textContent).toContain('opened');
        expect(screen.getByTestId('branch-row-CONT').textContent).toContain('contingency');
    });

    it('shows every kind of branch: a boundary line ends at the boundary, a 3-winding transformer\'s third leg rides on end 2', async () => {
        getActionBranchTable.mockResolvedValue({
            ...TABLE,
            rows: [
                row('BND', { kind: 'dangling', vl2: '', vl2_name: 'Boundary XES1', region2: null, country2: null, loading_after: null, loading_delta: null }),
                row('T3W', { kind: 'transformer3', kv2: 225, vl3: 'T3W_C', vl3_name: 'T3W C', kv3: 63 }),
                row('HV', { kind: 'hvdc', loading_before: null, loading_after: null, loading_delta: null }),
                row('PS', { kind: 'pst' }),
            ],
        });
        await renderReady();
        expect(screen.getByTestId('branch-table-kinds').textContent)
            .toBe('1 phase shifter · 1 3-winding transformer · 1 boundary line · 1 HVDC line');
        expect(screen.getByTestId('branch-row-BND').textContent).toContain('Boundary XES1');
        expect(screen.getByTestId('branch-row-T3W').textContent).toContain('400/225/63');
        expect(screen.getByTestId('branch-row-T3W').textContent).toContain('T3W B · T3W C');
        expect(screen.getByTestId('branch-row-HV-kind').textContent).toBe('HVDC');
        pick('kind', 'HVDC line', 'Phase shifter');
        expect(rowIds().sort()).toEqual(['HV', 'PS']);
        fireEvent.click(screen.getByTestId('branch-table-reset'));
        fireEvent.change(screen.getByTestId('branch-table-filter-vl2_name'), { target: { value: 't3w c' } });
        expect(rowIds()).toEqual(['T3W']);
    });

    it('shows the region and country columns the zoning gives, each with its filter', async () => {
        await renderReady();
        expect(screen.getAllByText('Region')).toHaveLength(2);
        expect(screen.getAllByText('Ctry')).toHaveLength(2);
        for (const key of ['region1', 'region2', 'country1', 'country2']) {
            expect(screen.getByTestId(`branch-table-filter-${key}`)).toBeTruthy();
        }
        expect(screen.getByTestId('branch-table-cross-border')).toBeTruthy();
    });

    it('puts each column\'s filter right under its header', async () => {
        await renderReady();
        const filterRow = screen.getByTestId('branch-table-filters');
        const headerRows = screen.getByTestId('branch-table').querySelectorAll('thead tr');
        expect(headerRows[headerRows.length - 1]).toBe(filterRow);
        for (const id of ['filter-name', 'filter-kind', 'filter-kv', 'filter-vl1_name', 'filter-region1', 'filter-country2', 'threshold-p_delta', 'threshold-loading_delta']) {
            expect(within(filterRow).getByTestId(`branch-table-${id}`)).toBeTruthy();
        }
        // One cell per column, in the columns' order.
        expect(filterRow.children).toHaveLength(screen.getByTestId('branch-table').querySelectorAll('col').length);
    });

    it('hides the zone columns and filters without zones', async () => {
        getActionBranchTable.mockResolvedValue({
            ...TABLE, zone_mesh: null, countries: {},
            rows: TABLE.rows.map(r => ({ ...r, region1: null, region2: null, country1: null, country2: null })),
        });
        await renderReady();
        expect(screen.queryByText('Region')).toBeNull();
        expect(screen.queryByText('Ctry')).toBeNull();
        expect(screen.queryByTestId('branch-table-filter-region1')).toBeNull();
        expect(screen.queryByTestId('branch-table-filter-country1')).toBeNull();
        expect(screen.queryByTestId('branch-table-cross-border')).toBeNull();
    });

    it('filters by voltage, cross-border and threshold, and resets', async () => {
        await renderReady();
        const kv = pick('kv', '225');
        expect(rowIds()).toEqual(['OPENED', 'DROP', 'XB']);
        fireEvent.click(within(screen.getByTestId('branch-table-filter-kv')).getByRole('checkbox', { checked: true }));
        fireEvent.keyDown(kv, { key: 'Escape' });
        expect(screen.queryByRole('listbox')).toBeNull();
        fireEvent.click(screen.getByTestId('branch-table-cross-border'));
        expect(rowIds()).toEqual(['XB']);
        fireEvent.click(screen.getByTestId('branch-table-cross-border'));

        fireEvent.change(screen.getByTestId('branch-table-threshold-loading_delta'), { target: { value: '+10' } });
        expect(rowIds()).toEqual(['BIG']);
        fireEvent.change(screen.getByTestId('branch-table-threshold-p_delta'), { target: { value: '500' } });
        expect(screen.getByText('No branch matches these filters.')).toBeTruthy();
        expect(count()).toBe('0 of 6 branches');
        expect(screen.getByText('2 filters on')).toBeTruthy();

        fireEvent.click(screen.getByTestId('branch-table-reset'));
        expect(rowIds()).toHaveLength(6);
    });

    it('marks an invalid threshold and filters nothing with it', async () => {
        await renderReady();
        const input = screen.getByTestId('branch-table-threshold-loading_after');
        fireEvent.change(input, { target: { value: 'abc' } });
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(rowIds()).toHaveLength(6);
    });

    it('filters a text column by its own values', async () => {
        await renderReady();
        fireEvent.change(screen.getByTestId('branch-table-filter-vl2_name'), { target: { value: 'drop_b' } });
        expect(rowIds()).toEqual(['DROP']);
        fireEvent.change(screen.getByTestId('branch-table-filter-vl2_name'), { target: { value: '' } });
        fireEvent.change(screen.getByTestId('branch-table-filter-name'), { target: { value: 'big name' } });
        expect(rowIds()).toEqual(['BIG']);
    });

    it('filters a zone column by its own end, or by either end', async () => {
        await renderReady();
        const button = pick('region2', 'Lyon');
        // End 2's picker lists end 2's own regions.
        expect(screen.getByRole('option', { name: /Marseille/ })).toBeTruthy();
        expect(rowIds()).toEqual(['OPENED', 'BIG', 'SMALL', 'CONT']);
        fireEvent.keyDown(button, { key: 'Escape' });
        expect(screen.queryByRole('option')).toBeNull();
        expect(within(screen.getByTestId('branch-table-filter-region2')).getByText('Lyon')).toBeTruthy();
        // Lyon at either end: DROP and XB, Lyon at end 1, join.
        fireEvent.click(screen.getByTestId('branch-table-either-end'));
        expect(rowIds()).toEqual(['OPENED', 'BIG', 'DROP', 'XB', 'SMALL', 'CONT']);
    });

    it('sorts by a header — a figure largest first, then flipped — and logs it', async () => {
        await renderReady();
        fireEvent.click(screen.getByTestId('branch-table-sort-p_delta'));
        expect(rowIds().slice(0, 3)).toEqual(['DROP', 'OPENED', 'BIG']);
        fireEvent.click(screen.getByTestId('branch-table-sort-p_delta'));
        // No flow change on either: the larger loading change breaks the tie.
        expect(rowIds().slice(0, 2)).toEqual(['XB', 'CONT']);
        fireEvent.click(screen.getByTestId('branch-table-sort-name'));
        expect(rowIds()[0]).toBe('BIG');
        const sorted = interactionLogger.getLog().filter(e => e.type === 'branch_table_sorted').map(e => e.details);
        expect(sorted).toEqual([
            { column: 'p_delta', direction: 'desc' },
            { column: 'p_delta', direction: 'asc' },
            { column: 'name', direction: 'asc' },
        ]);
    });

    it('logs the filters once the typing pauses', async () => {
        await renderReady();
        vi.useFakeTimers();
        const search = screen.getByTestId('branch-table-filter-name');
        fireEvent.change(search, { target: { value: 'd' } });
        fireEvent.change(search, { target: { value: 'dr' } });
        act(() => { vi.advanceTimersByTime(1000); });
        const filtered = interactionLogger.getLog().filter(e => e.type === 'branch_table_filtered');
        expect(filtered).toHaveLength(1);
        expect(filtered[0].details).toEqual({
            action_id: 'act_1', text: { name: 'dr' }, kinds: [], voltages: [], zones: {}, either_end: false, cross_border: false, thresholds: {},
        });
    });

    it('zooms the action\'s diagram on the branch of a row clicked, and stays open', async () => {
        const onLocate = vi.fn();
        const onClose = vi.fn();
        await renderReady({ onLocate, onClose });
        fireEvent.click(screen.getByTestId('branch-row-BIG-kind'));
        expect(onLocate).toHaveBeenCalledWith('BIG');
        expect(screen.getByTestId('branch-row-BIG')).toHaveClass('selected');
        // The name's button (the keyboard's way in) is the same click.
        fireEvent.click(screen.getByTestId('branch-row-DROP-name'));
        expect(onLocate).toHaveBeenLastCalledWith('DROP');
        expect(onLocate).toHaveBeenCalledTimes(2);
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByTestId('branch-table-panel')).toBeTruthy();
    });

    it('opens a substation\'s SLD from its name, not the row\'s zoom', async () => {
        const onLocate = vi.fn();
        const onOpenSld = vi.fn();
        getActionBranchTable.mockResolvedValue({
            ...TABLE,
            rows: [
                ...TABLE.rows,
                row('T3W', { kind: 'transformer3', vl3: 'T3W_C', vl3_name: 'T3W C', kv3: 63 }),
                row('BND', { kind: 'dangling', vl2: '', vl2_name: 'Boundary XES1' }),
            ],
        });
        await renderReady({ onLocate, onOpenSld });
        const vl = screen.getByTestId('branch-row-BIG-vl2');
        expect(vl.tagName).toBe('BUTTON');
        expect(vl.textContent).toBe('BIG B');
        expect(vl.getAttribute('title')).toMatch(/BIG_B\nClick: open its single-line diagram/);
        fireEvent.click(vl);
        expect(onOpenSld).toHaveBeenCalledWith('BIG_B');
        expect(onLocate).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('branch-row-T3W-vl3'));
        expect(onOpenSld).toHaveBeenLastCalledWith('T3W_C');
        // A boundary has no voltage level, so no SLD.
        expect(screen.queryByTestId('branch-row-BND-vl2')).toBeNull();
        expect(screen.getByTestId('branch-row-BND').textContent).toContain('Boundary XES1');
    });

    it('follows a new action: the last rows stay, dimmed, until the new ones arrive', async () => {
        let resolve: (d: BranchTableData) => void = () => {};
        const { rerender } = await renderReady();
        getActionBranchTable.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
        rerender(<Harness actionId="act_2" />);
        expect(screen.getByTestId('branch-table-updating')).toBeTruthy();
        expect(rowIds()).toHaveLength(6);
        await act(async () => { resolve({ ...TABLE, action_id: 'act_2', rows: [row('NEW')] }); });
        expect(rowIds()).toEqual(['NEW']);
        expect(screen.queryByTestId('branch-table-updating')).toBeNull();
        expect(interactionLogger.getLog().map(e => [e.type, e.details])).toContainEqual(['branch_table_action_changed', { action_id: 'act_2' }]);
    });

    it('moves by its title bar, not by its controls', async () => {
        await renderReady();
        const panel = screen.getByTestId('branch-table-panel');
        const bar = screen.getByTestId('branch-table-titlebar');
        const [x0, y0] = [parseFloat(panel.style.left), parseFloat(panel.style.top)];
        fireEvent.pointerDown(bar, { button: 0, clientX: x0 + 50, clientY: y0 + 10, pointerId: 1 });
        fireEvent.pointerMove(bar, { clientX: x0 + 10, clientY: y0 - 30, pointerId: 1 });
        fireEvent.pointerUp(bar, { pointerId: 1 });
        expect([parseFloat(panel.style.left), parseFloat(panel.style.top)]).toEqual([x0 - 40, Math.max(0, y0 - 40)]);
        fireEvent.pointerDown(screen.getByTestId('branch-table-close'), { button: 0, clientX: 0, clientY: 0, pointerId: 2 });
        fireEvent.pointerMove(bar, { clientX: 400, clientY: 400, pointerId: 2 });
        expect(parseFloat(panel.style.left)).toBe(x0 - 40);
    });

    it('opens in a window of its own and comes back, without reading the table again', async () => {
        const popupDoc = document.implementation.createHTMLDocument('popup');
        const close = vi.fn();
        const popup = { document: popupDoc, closed: false, close, focus: vi.fn(), addEventListener: vi.fn() };
        const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
        await renderReady();
        fireEvent.click(screen.getByTestId('branch-table-window'));
        expect(open).toHaveBeenCalledWith('', 'costudy4grid_branch_table', expect.any(String));
        expect(popupDoc.querySelector('[data-testid="branch-table"]')).not.toBeNull();
        expect(screen.getByTestId('branch-table-panel').style.display).toBe('none');
        const back = popupDoc.querySelector<HTMLButtonElement>('[data-testid="branch-table-window"]')!;
        expect(back.textContent).toContain('Back into the app');
        // A bare document has no window for testing-library's events: a native click.
        act(() => back.click());
        await waitFor(() => expect(close).toHaveBeenCalled());
        expect(screen.getByTestId('branch-table-panel').style.display).toBe('flex');
        expect(screen.getByTestId('branch-table')).toBeTruthy();
        expect(getActionBranchTable).toHaveBeenCalledTimes(1);
        expect(interactionLogger.getLog().map(e => e.type)).toEqual(expect.arrayContaining(['branch_table_detached', 'branch_table_attached']));
        open.mockRestore();
    });

    it('exports the rows shown as CSV', async () => {
        const createObjectURL = vi.fn(() => 'blob:x');
        const revokeObjectURL = vi.fn();
        Object.assign(URL, { createObjectURL, revokeObjectURL });
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        await renderReady();
        pick('kv', '225');
        fireEvent.click(screen.getByTestId('branch-table-export'));
        expect(click).toHaveBeenCalled();
        expect(createObjectURL).toHaveBeenCalled();
        expect(interactionLogger.getLog().map(e => [e.type, e.details])).toContainEqual(
            ['branch_table_exported', { action_id: 'act_1', n_rows: 3 }]);
        click.mockRestore();
    });

    it('explains a missing simulated state and retries', async () => {
        getActionBranchTable.mockRejectedValueOnce({
            response: { status: 400, data: { detail: 'not found', code: 'ACTION_RESULT_UNAVAILABLE' } },
        });
        render(<Harness />);
        const error = await screen.findByTestId('branch-table-error');
        expect(error.textContent).toMatch(/not in memory/);
        fireEvent.click(within(error).getByText('Retry'));
        await screen.findByTestId('branch-table');
        expect(getActionBranchTable).toHaveBeenCalledTimes(2);
    });

    it('warns when the action\'s load flow did not converge', async () => {
        getActionBranchTable.mockResolvedValue({ ...TABLE, lf_converged: false, non_convergence: 'diverged' });
        await renderReady();
        expect(screen.getByTestId('branch-table-divergent').textContent).toMatch(/did not converge.*diverged/);
    });

    it('closes from its ✕ and logs it', async () => {
        const onClose = vi.fn();
        const { rerender } = await renderReady({ onClose });
        fireEvent.click(screen.getByTestId('branch-table-close'));
        expect(onClose).toHaveBeenCalled();
        rerender(<Harness actionId={null} onClose={onClose} />);
        await waitFor(() => expect(interactionLogger.getLog().map(e => e.type)).toContain('branch_table_closed'));
    });
});

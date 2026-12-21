// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import React from 'react';
import Select, { type MultiValue, type StylesConfig } from 'react-select';
import { colors, radius, text } from '../styles/tokens';

export interface PickOption {
    value: string;
    label: string;
    /** Rows with that value — shown beside it in the menu. */
    count: number;
}

interface ColumnPickerProps {
    /** Accessible name: what the column holds (`End 1 region`). */
    label: string;
    options: PickOption[];
    /** The values picked; [] = all. */
    value: string[];
    onChange: (next: string[]) => void;
    testId?: string;
}

const pickerStyles = (active: boolean): StylesConfig<PickOption, true> => ({
    control: (base, state) => ({
        ...base, minHeight: 24, height: 24, cursor: 'pointer', fontSize: text.xs, borderRadius: radius.sm,
        background: active ? colors.brandSoft : colors.surface,
        borderColor: active || state.isFocused ? colors.brand : colors.border,
        boxShadow: 'none',
    }),
    valueContainer: base => ({ ...base, padding: '0 2px 0 5px', flexWrap: 'nowrap' }),
    placeholder: base => ({
        ...base, margin: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        color: active ? colors.brandStrong : colors.textTertiary, fontWeight: active ? 600 : 400,
    }),
    input: base => ({ ...base, margin: 0, padding: 0, color: colors.textPrimary }),
    indicatorSeparator: () => ({ display: 'none' }),
    // A small arrow: the value must stay whole in a 66 px kV column.
    dropdownIndicator: base => ({ ...base, padding: '0 2px 0 0', '& svg': { width: 13, height: 13 } }),
    indicatorsContainer: base => ({ ...base, height: 22 }),
    menu: base => ({ ...base, width: 'max-content', minWidth: '100%', maxWidth: 280, background: colors.surface }),
    menuPortal: base => ({ ...base, zIndex: 10001 }),
    option: (base, state) => ({
        ...base, padding: '4px 10px', fontSize: text.xs, cursor: 'pointer', color: colors.textPrimary,
        background: state.isFocused ? colors.borderSubtle : 'transparent',
    }),
});

/**
 * A column's value filter, sized for the filter row under a table header:
 * a compact control that reads `All`, the value picked or `N picked`, over
 * a menu of the column's values (ticked when picked, with their count) that
 * stays open while several are picked.
 */
const ColumnPicker: React.FC<ColumnPickerProps> = ({ label, options, value, onChange, testId }) => {
    const picked = options.filter(o => value.includes(o.value));
    const summary = value.length === 0
        ? 'All'
        : value.length === 1 ? (picked[0]?.label ?? value[0]) : `${value.length} picked`;
    return (
        <div data-testid={testId} title={value.length > 1 ? picked.map(o => o.label).join(', ') : undefined}>
            <Select<PickOption, true>
                isMulti
                options={options}
                value={picked}
                onChange={(next: MultiValue<PickOption>) => onChange(next.map(o => o.value))}
                controlShouldRenderValue={false}
                hideSelectedOptions={false}
                closeMenuOnSelect={false}
                isClearable={false}
                isSearchable={options.length > 8}
                placeholder={summary}
                aria-label={`Filter ${label}`}
                noOptionsMessage={() => 'No value'}
                formatOptionLabel={(o, { context, selectValue }) => (context === 'menu' ? (
                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}>
                        <span aria-hidden style={{ width: '10px', color: colors.brand, fontWeight: 700 }}>
                            {selectValue.some(s => s.value === o.value) ? '✓' : ''}
                        </span>
                        <span style={{ flex: 1 }}>{o.label}</span>
                        <span style={{ color: colors.textTertiary, fontVariantNumeric: 'tabular-nums' }}>{o.count}</span>
                    </span>
                ) : o.label)}
                menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                menuPosition="fixed"
                styles={pickerStyles(value.length > 0)}
            />
        </div>
    );
};

export default ColumnPicker;

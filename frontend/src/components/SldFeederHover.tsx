// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { VlOverlay } from '../types';
import { colors, radius, space, text } from '../styles/tokens';
import {
    buildSldFeederIndex, findHoveredFeeder, readSldFeeder, type SldFeederReading,
} from '../utils/svg/sldFeederReading';

const TOOLTIP_OFFSET_PX = 14;

interface SldFeederHoverProps {
    /** The SLD overlay's body: the SVG's container, and the box the tooltip stays in. */
    bodyRef: RefObject<HTMLDivElement | null>;
    overlay: VlOverlay;
    displayName?: (id: string) => string;
    /** The topology preview greys stale flows: nothing to tell then. */
    disabled?: boolean;
}

const fmtPower = (v: number | null, unit: string) => (v === null ? '—' : `${Math.round(v)} ${unit}`);
const fmtLoading = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)} %`);
const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;

/**
 * Hovering a feeder of the SLD — its symbol, its name, its P / Q arrows —
 * tells its flows and its loading, as hovering a branch of the NAD does. The
 * listeners are delegated on the overlay body and the state is local, so the
 * overlay itself does not re-render while the pointer moves.
 */
export default function SldFeederHover({ bodyRef, overlay, displayName, disabled }: SldFeederHoverProps) {
    const index = useMemo(() => buildSldFeederIndex(overlay.sldMetadata), [overlay.sldMetadata]);
    // The reading is taken in the event handler (it reads the diagram's DOM), and
    // tied to the SVG it was read from: a new diagram hides it.
    const [hovered, setHovered] = useState<{ svg: string | null; reading: SldFeederReading } | null>(null);
    const tooltipRef = useRef<HTMLDivElement>(null);
    const pointerRef = useRef({ x: 0, y: 0 });
    const shownRef = useRef<{ svg: string | null; equipmentId: string } | null>(null);
    // The listeners below depend on the diagram only; the data they read is the latest.
    const latest = useRef({ overlay, displayName, index });
    useEffect(() => { latest.current = { overlay, displayName, index }; });

    // Beside the pointer, on the side where the tooltip fits in the body.
    const place = useCallback(() => {
        const tip = tooltipRef.current;
        const body = bodyRef.current;
        if (!tip || !body) return;
        const { x, y } = pointerRef.current;
        const w = tip.offsetWidth;
        const h = tip.offsetHeight;
        const left = x + TOOLTIP_OFFSET_PX + w > body.clientWidth ? Math.max(0, x - TOOLTIP_OFFSET_PX - w) : x + TOOLTIP_OFFSET_PX;
        const top = y + TOOLTIP_OFFSET_PX + h > body.clientHeight ? Math.max(0, y - TOOLTIP_OFFSET_PX - h) : y + TOOLTIP_OFFSET_PX;
        tip.style.left = `${left}px`;
        tip.style.top = `${top}px`;
    }, [bodyRef]);

    useEffect(() => {
        const container = bodyRef.current;
        if (!container || disabled) return;
        const show = (equipmentId: string | null) => {
            const { overlay: current, displayName: name, index: idx } = latest.current;
            const shown = shownRef.current;
            if (shown?.equipmentId === equipmentId && shown?.svg === current.svg) return;
            shownRef.current = equipmentId === null ? null : { svg: current.svg, equipmentId };
            setHovered(equipmentId === null ? null
                : { svg: current.svg, reading: readSldFeeder(equipmentId, container, idx, current, name) });
        };
        const onMove = (ev: MouseEvent) => {
            // A press is a pan (or a click on a switch), not a reading.
            if (ev.buttons !== 0) { show(null); return; }
            const rect = container.getBoundingClientRect();
            pointerRef.current = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
            show(findHoveredFeeder(ev.target as Element | null, container, latest.current.index));
            place();
        };
        const onLeave = () => show(null);
        container.addEventListener('mousemove', onMove);
        container.addEventListener('mouseleave', onLeave);
        return () => {
            container.removeEventListener('mousemove', onMove);
            container.removeEventListener('mouseleave', onLeave);
            shownRef.current = null;
        };
    }, [bodyRef, disabled, place]);

    // A newly shown tooltip goes where the pointer is (it then follows it in onMove).
    useLayoutEffect(place, [hovered, place]);

    if (disabled || !hovered || hovered.svg !== overlay.svg) return null;
    return <FeederTooltip ref={tooltipRef} reading={hovered.reading} />;
}

function FeederTooltip({ ref, reading }: { ref: RefObject<HTMLDivElement | null>; reading: SldFeederReading }) {
    const cell = { padding: `1px ${space[2]}`, whiteSpace: 'nowrap' as const };
    const value = { ...cell, textAlign: 'right' as const, fontWeight: 600 };
    const label = { ...cell, paddingLeft: 0, color: colors.textSecondary };
    const { loading } = reading;
    const deltas = [
        reading.deltaP !== undefined && `ΔP ${signed(reading.deltaP)} MW`,
        reading.deltaQ !== undefined && `ΔQ ${signed(reading.deltaQ)} MVAr`,
        reading.deltaLoading !== undefined && `Δ loading ${signed(reading.deltaLoading)} pts`,
    ].filter(Boolean);
    return (
        <div ref={ref} data-testid="sld-feeder-tooltip" data-feeder={reading.equipmentId} style={{
            position: 'absolute', left: 0, top: 0, maxWidth: '360px', zIndex: 5, pointerEvents: 'none',
            background: colors.surface, color: colors.textPrimary, border: `1px solid ${colors.border}`,
            borderRadius: radius.md, boxShadow: '0 4px 14px rgba(0,0,0,0.18)', padding: space[2],
            fontSize: text.xs, lineHeight: 1.4, userSelect: 'none',
        }}>
            <div style={{ fontWeight: 700, marginBottom: space[1] }}>{reading.name}</div>
            <table style={{ borderCollapse: 'collapse' }}>
                <tbody>
                    <tr><td style={label}>P</td><td style={value}>{fmtPower(reading.p, 'MW')}</td></tr>
                    <tr><td style={label}>Q</td><td style={value}>{fmtPower(reading.q, 'MVAr')}</td></tr>
                    {loading && (
                        <>
                            <tr><td style={label}>{`Loading · ${reading.vl}`}</td><td style={value}>{fmtLoading(loading.here)}</td></tr>
                            {reading.farVl && (
                                <tr><td style={label}>{`Loading · ${reading.farVl}`}</td><td style={value}>{fmtLoading(loading.far)}</td></tr>
                            )}
                        </>
                    )}
                </tbody>
            </table>
            {deltas.length > 0 && (
                <div style={{ marginTop: space[1], color: colors.textSecondary }}>{deltas.join(' · ')}</div>
            )}
        </div>
    );
}

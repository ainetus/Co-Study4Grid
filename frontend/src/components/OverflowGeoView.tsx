// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
    ActionDetail, ActionOverviewFilters, DiagramData, FeedRevealState, MetadataIndex, UnsimulatedActionScoreInfo, ViewBox,
} from '../types';
import { usePanZoom } from '../hooks/usePanZoom';
import { useOverviewPins } from '../hooks/useOverviewPins';
import { useOverflowGeoGraph } from '../hooks/useOverflowGeoGraph';
import { usePinPopover } from '../hooks/usePinPopover';
import { colors, radius, space, text } from '../styles/tokens';
import { interactionLogger } from '../utils/interactionLogger';
import { filterInspectables } from '../utils/inspectables';
import { prepareDimmedNad } from '../utils/svg/dimmedNad';
import { invalidateIdMapCache } from '../utils/svg/idMap';
import { applyActionOverviewHighlights, applyActionOverviewPins, rescaleActionOverviewPins } from '../utils/svg/actionPinRender';
import { attachVlInteractions } from '../utils/svg/vlInteractions';
import { computeActionOverviewFitRect, computeEquipmentFitRect } from '../utils/svg/fitRect';
import { rescaleOverflowGeoLayer } from '../utils/svg/overflowGeoRender';
import type { OverflowPin } from '../utils/svg/overflowPinPayload';
import type { ActionPinInfo, CombinedPinInfo } from '../utils/svg/actionPinData';
import { POPOVER_MAX_HEIGHT, POPOVER_WIDTH, computePopoverStyle } from '../utils/popoverPlacement';
import ActionCardPopover from './ActionCardPopover';
import BranchLabelLayer from './BranchLabelLayer';
import InspectSearchField from './InspectSearchField';
import OverflowGeoLayersPanel from './OverflowGeoLayersPanel';

interface OverflowGeoViewProps {
    /** The overflow HTML the hierarchical view shows (`/results/pdf/<file>`) — none before an analysis. */
    pdfUrl?: string | null;
    n1Diagram: DiagramData | null;
    n1MetaIndex: MetadataIndex | null;
    /** On screen (the tab in Geo, or detached): gates pan / zoom, logged as `overview_shown` / `overview_hidden`. */
    visible: boolean;
    actions?: Record<string, ActionDetail> | null;
    monitoringFactor: number;
    displayName?: (id: string) => string;
    /** Double-click on a voltage level: its SLD. */
    onVlOpen?: (vlId: string) => void;
    /** The action's card clicked in the popover: the action, on the Remedial action tab. */
    onActionSelect: (actionId: string) => void;
    onActionFavorite?: (actionId: string) => void;
    onActionReject?: (actionId: string) => void;
    selectedActionIds?: Set<string>;
    rejectedActionIds?: Set<string>;
    /** Single click on a pin: the feed scrolls to (reveals) its card. */
    onPinPreview?: (actionId: string) => void;
    /** The contingency and the N-1 overloads: haloed, and framed with the pins. */
    contingency: string | null;
    overloadedLines: readonly string[];
    inspectableItems: readonly string[];
    /** Each pan / zoom: the tied-tabs sync reads it from React state. */
    onPzChange?: (pz: ReturnType<typeof usePanZoom>) => void;
    isTied?: boolean;
    onToggleTie?: () => void;
    isDetached?: boolean;
    /** Shared with the action feed (severity, action type, Max loading, Show unsimulated, Combined only). */
    filters?: ActionOverviewFilters;
    onFiltersChange?: (next: ActionOverviewFilters) => void;
    unsimulatedActionIds?: readonly string[];
    unsimulatedActionInfo?: Readonly<Record<string, UnsimulatedActionScoreInfo>>;
    /** Double-click on an un-simulated pin: simulate it (the operator stays here). */
    onSimulateUnsimulatedAction?: (actionId: string) => void;
    /** Pins of listed suggestions carry the feed badge; hidden ones are translucent. */
    feedReveal?: FeedRevealState;
    pinsEnabled?: boolean;
    onPinsToggle?: (enabled: boolean) => void;
    /** Double-click on a simulated pin: its substation's post-action SLD. */
    onPinDoubleClick?: (actionId: string, substation: string) => void;
    /** The hierarchical view's pins: the substation each action sits on, for the double-click. */
    overflowPins?: ReadonlyArray<OverflowPin>;
    /** The analysis is running: said over the map until its graph comes. */
    analysisLoading?: boolean;
    /** The value labels on the graph's lines — the Values switch every tab shares. */
    values?: boolean;
}

const ZOOM_STEP_IN = 0.8;
const ZOOM_STEP_OUT = 1.25;
const scaleViewBox = (vb: ViewBox, factor: number): ViewBox => ({
    x: vb.x + (vb.w * (1 - factor)) / 2, y: vb.y + (vb.h * (1 - factor)) / 2, w: vb.w * factor, h: vb.h * factor,
});
const roundUnit = (v: number) => Math.round(v * 100) / 100;
const NO_PINS: { pins: ActionPinInfo[]; combinedPins: CombinedPinInfo[]; unsimulatedPins: ActionPinInfo[] } = {
    pins: [], combinedPins: [], unsimulatedPins: [],
};
const unionRect = (a: ViewBox | null, b: ViewBox | null): ViewBox | null => {
    if (!a || !b) return a ?? b;
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

// The canvas gesture proxy draws the network only: the pins, the graph and
// the dimming would vanish during a gesture. A view that settles is logged.
const GEO_PZ_OPTIONS = {
    gestureProxy: false,
    onGestureSettled: (vb: ViewBox) => interactionLogger.record('overview_view_settled', {
        x: roundUnit(vb.x), y: roundUnit(vb.y), w: roundUnit(vb.w), h: roundUnit(vb.h),
    }),
};

const controlButtonStyle: React.CSSProperties = {
    background: colors.surface, color: colors.textPrimary, border: `1px solid ${colors.border}`, borderRadius: 4,
    padding: '5px 12px', cursor: 'pointer', fontSize: 14, fontWeight: 600, boxShadow: '0 2px 5px rgba(0,0,0,0.15)',
};

/**
 * The Overflow Analysis & Actions tab's Geo view (its default): the N-1
 * network diagram, dimmed, with the remedial actions pinned on it — the
 * former Remedial action overview — and, once an analysis has built one,
 * the overflow graph drawn over it: each line along its branch, coloured
 * by the sign of its report (the Impacts palette), as wide as the square
 * root of it, arrowed along the flow, labelled by BranchLabelLayer; an
 * overload under the orange halo, the constrained path on a dark casing;
 * each node ringed on its voltage-level disk, a hub in a diamond.
 *
 * Pins: single click opens the action's card next to it (a click on the
 * card opens the action on the Remedial action tab), double-click opens
 * the post-action SLD, double-click on an un-simulated pin simulates it.
 * Combined actions are drawn between their two constituents; crowded pins
 * are spread. The view frames the contingency, the overloads, the pins and
 * the graph; zoom, Unzoom, the asset focus and, detached, the Tie work as on
 * the state tabs. Voltage levels: hover name, click zooms on it,
 * double-click opens its SLD.
 */
const OverflowGeoView: React.FC<OverflowGeoViewProps> = ({
    pdfUrl, n1Diagram, n1MetaIndex, visible, actions, monitoringFactor, displayName, onVlOpen,
    onActionSelect, onActionFavorite, onActionReject, selectedActionIds, rejectedActionIds, onPinPreview,
    contingency, overloadedLines, inspectableItems, onPzChange, isTied, onToggleTie, isDetached,
    filters, onFiltersChange, unsimulatedActionIds, unsimulatedActionInfo, onSimulateUnsimulatedAction, feedReveal,
    pinsEnabled = true, onPinsToggle, onPinDoubleClick, overflowPins, analysisLoading = false, values = true,
}) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const svgSource = n1Diagram?.svg ?? null;
    // The diagram's own viewBox: a mounted N-1 element carries the N-1
    // tab's current zoom in its `viewBox` attribute instead.
    const fullViewBox = n1Diagram?.originalViewBox ?? null;
    const svgReady = svgSource != null;
    const preparedSvg = useMemo(() => prepareDimmedNad(svgSource, fullViewBox), [svgSource, fullViewBox]);

    // Mounted before usePanZoom caches its svg (declared first on purpose).
    useLayoutEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        if (preparedSvg) container.replaceChildren(preparedSvg);
        else container.replaceChildren();
        invalidateIdMapCache(container);
    }, [preparedSvg]);

    const geo = useOverflowGeoGraph(containerRef, pdfUrl, preparedSvg, n1Diagram, n1MetaIndex, visible);
    const { filters: activeFilters, pins, combinedPins, unsimulatedPins } = useOverviewPins({
        actions, n1MetaIndex, monitoringFactor, filters, unsimulatedActionIds, unsimulatedActionInfo,
    });
    const shown = useMemo(
        () => (pinsEnabled ? { pins, combinedPins, unsimulatedPins } : NO_PINS),
        [pinsEnabled, pins, combinedPins, unsimulatedPins],
    );
    const { pins: shownPins, combinedPins: shownCombined, unsimulatedPins: shownUnsimulated } = shown;

    // The frame: contingency + overloads + pins, and the graph. Kept by
    // value, so a re-render with the same frame (a star, a reject) does not
    // move the view — usePanZoom re-applies a new initial view box.
    const fitRect = useMemo<ViewBox | null>(() => {
        const overview = n1MetaIndex
            ? computeActionOverviewFitRect(n1MetaIndex, contingency, overloadedLines, [...shownPins, ...shownCombined, ...shownUnsimulated])
            : null;
        return unionRect(overview, geo.graphFit);
    }, [n1MetaIndex, contingency, overloadedLines, shownPins, shownCombined, shownUnsimulated, geo.graphFit]);
    const [frame, setFrame] = useState<ViewBox | null>(null);
    const target = fitRect ?? fullViewBox;
    if (target !== frame && (!target || !frame
        || target.x !== frame.x || target.y !== frame.y || target.w !== frame.w || target.h !== frame.h)) {
        setFrame(target);
    }
    const initialViewBox = frame;
    const pz = usePanZoom(containerRef, initialViewBox, visible && svgReady, GEO_PZ_OPTIONS);
    useEffect(() => { onPzChange?.(pz); }, [pz, onPzChange]);

    const popover = usePinPopover(containerRef);
    const { open: openPopover, dismiss: dismissPopover, close: closePopover } = popover;
    const handlePinClick = useCallback((actionId: string, screenPos: { x: number; y: number }) => {
        interactionLogger.record('overview_pin_clicked', { action_id: actionId });
        openPopover(actionId, screenPos);
        onPinPreview?.(actionId);
    }, [openPopover, onPinPreview]);
    const substationOf = useMemo(() => new Map((overflowPins ?? []).map(p => [p.actionId, p.substation] as const)), [overflowPins]);
    const handlePinDoubleClick = useCallback((actionId: string) => {
        dismissPopover();
        const substation = substationOf.get(actionId);
        if (onPinDoubleClick && substation) {
            onPinDoubleClick(actionId, substation);
            return;
        }
        // No substation known: drill into the action instead.
        interactionLogger.record('overview_pin_double_clicked', { action_id: actionId });
        onActionSelect(actionId);
    }, [dismissPopover, substationOf, onPinDoubleClick, onActionSelect]);
    const handleUnsimulatedPinDoubleClick = useCallback((actionId: string) => {
        interactionLogger.record('overview_unsimulated_pin_simulated', { action_id: actionId });
        dismissPopover();
        if (onSimulateUnsimulatedAction) onSimulateUnsimulatedAction(actionId);
        else onActionSelect(actionId);
    }, [dismissPopover, onSimulateUnsimulatedAction, onActionSelect]);

    // The contingency + overload halos the N-1 tab shows, behind the NAD.
    useEffect(() => {
        const container = containerRef.current;
        if (!svgReady || !container) return;
        applyActionOverviewHighlights(container, n1MetaIndex ?? null, contingency, overloadedLines);
    }, [svgReady, preparedSvg, n1MetaIndex, contingency, overloadedLines]);

    // Appended to the SVG itself, so the viewBox pan / zoom moves them.
    useEffect(() => {
        const container = containerRef.current;
        if (!svgReady || !container) return;
        applyActionOverviewPins(container, shownPins, handlePinClick, handlePinDoubleClick, {
            selectedActionIds, rejectedActionIds, feedReveal,
            combinedPins: shownCombined, unsimulatedPins: shownUnsimulated,
            onUnsimulatedPinDoubleClick: handleUnsimulatedPinDoubleClick,
        });
        rescaleActionOverviewPins(container);
    }, [shownPins, shownCombined, shownUnsimulated, handlePinClick, handlePinDoubleClick, handleUnsimulatedPinDoubleClick,
        svgReady, preparedSvg, selectedActionIds, rejectedActionIds, feedReveal]);

    // Pins, arrows and names at a constant screen size whatever the zoom:
    // usePanZoom writes the viewBox directly, so watch the attribute —
    // one rescale per frame at most (getScreenCTM forces a layout).
    useEffect(() => {
        const container = containerRef.current;
        const svg = container?.querySelector('svg');
        if (!visible || !container || !svg) return;
        let raf: number | null = null;
        const rescale = () => {
            if (raf !== null) return;
            raf = requestAnimationFrame(() => {
                raf = null;
                rescaleOverflowGeoLayer(container);
                rescaleActionOverviewPins(container);
            });
        };
        rescaleOverflowGeoLayer(container);
        rescaleActionOverviewPins(container);
        const observer = new MutationObserver(rescale);
        observer.observe(svg, { attributes: true, attributeFilter: ['viewBox'] });
        return () => {
            observer.disconnect();
            if (raf !== null) cancelAnimationFrame(raf);
        };
    }, [visible, preparedSvg, geo.graph, shownPins]);

    const wasVisibleRef = useRef(false);
    useEffect(() => {
        if (visible && !wasVisibleRef.current) {
            interactionLogger.record('overview_shown', { has_pins: shownPins.length > 0, pin_count: shownPins.length });
        } else if (!visible && wasVisibleRef.current) {
            interactionLogger.record('overview_hidden');
        }
        wasVisibleRef.current = visible;
    }, [visible, shownPins.length]);

    // Voltage levels as on the state tabs: hover name, click zooms on
    // it, double-click opens its SLD.
    const latest = useRef({ pz, onVlOpen, n1MetaIndex });
    useLayoutEffect(() => { latest.current = { pz, onVlOpen, n1MetaIndex }; });
    useEffect(() => {
        const container = containerRef.current;
        if (!container || !preparedSvg || !n1MetaIndex) return;
        return attachVlInteractions(container, n1MetaIndex, {
            displayName,
            onSelect: vlId => {
                const fit = computeEquipmentFitRect(latest.current.n1MetaIndex, vlId);
                if (fit) latest.current.pz.setViewBox(fit);
            },
            onOpenSld: vlId => {
                latest.current.onVlOpen?.(vlId);
                interactionLogger.record('overflow_node_double_clicked', { name: vlId });
            },
        });
    }, [preparedSvg, n1MetaIndex, displayName]);

    // Asset focus, consumed once: re-running it on each pan / zoom would
    // pull the operator back onto the asset as they zoom out.
    const lastFocusedRef = useRef<string | null>(null);
    const [inspectQuery, setInspectQuery] = useState('');
    const filteredInspectables = useMemo(
        () => filterInspectables(inspectableItems, inspectQuery, displayName, 20),
        [inspectQuery, inspectableItems, displayName],
    );
    const exactInspectMatch = useMemo(() => {
        if (!inspectQuery) return null;
        const q = inspectQuery.toUpperCase();
        return inspectableItems.find(item => item.toUpperCase() === q) ?? null;
    }, [inspectQuery, inspectableItems]);
    useEffect(() => {
        if (!svgReady || !visible || !n1MetaIndex) return;
        if (exactInspectMatch === lastFocusedRef.current) return;
        if (exactInspectMatch) {
            interactionLogger.record('overview_inspect_changed', { query: exactInspectMatch, action: 'focus' });
            const fit = computeEquipmentFitRect(n1MetaIndex, exactInspectMatch);
            if (fit) pz.setViewBox(fit);
        } else if (lastFocusedRef.current && initialViewBox) {
            interactionLogger.record('overview_inspect_changed', { query: '', action: 'cleared' });
            pz.setViewBox(initialViewBox);
        }
        lastFocusedRef.current = exactInspectMatch;
    }, [exactInspectMatch, svgReady, visible, n1MetaIndex, pz, initialViewBox]);
    const focusEquipment = useCallback((equipmentId: string) => {
        const fit = computeEquipmentFitRect(n1MetaIndex, equipmentId);
        if (fit) pz.setViewBox(fit);
        lastFocusedRef.current = equipmentId;
    }, [n1MetaIndex, pz]);

    const handleZoomIn = () => {
        if (!pz.viewBox) return;
        interactionLogger.record('overview_zoom_in');
        pz.setViewBox(scaleViewBox(pz.viewBox, ZOOM_STEP_IN));
    };
    const handleZoomOut = () => {
        if (!pz.viewBox) return;
        interactionLogger.record('overview_zoom_out');
        pz.setViewBox(scaleViewBox(pz.viewBox, ZOOM_STEP_OUT));
    };
    const handleReset = () => {
        interactionLogger.record('overview_zoom_fit');
        if (initialViewBox) pz.setViewBox(initialViewBox);
        // Typing the same asset again focuses it again.
        lastFocusedRef.current = null;
    };

    const togglePins = useCallback((enabled: boolean) => {
        onPinsToggle?.(enabled);
        interactionLogger.record('overflow_pins_toggled', { enabled });
    }, [onPinsToggle]);
    const toggleUnsimulated = useCallback((enabled: boolean) => {
        interactionLogger.record('overview_unsimulated_toggled', { enabled });
        onFiltersChange?.({ ...activeFilters, showUnsimulated: enabled });
    }, [activeFilters, onFiltersChange]);
    const toggleCombinedOnly = useCallback((enabled: boolean) => {
        interactionLogger.record('overview_filter_changed', { kind: 'combined_only', enabled });
        onFiltersChange?.({ ...activeFilters, showCombinedOnly: enabled });
    }, [activeFilters, onFiltersChange]);

    // Pins whose card the action feed lists: the panel's legend explains their badge.
    const feedPinCount = useMemo(() => {
        const listed = feedReveal?.displayedIds;
        if (!listed) return 0;
        return pins.filter(p => listed.has(p.id)).length + combinedPins.filter(cp => listed.has(cp.pairId)).length;
    }, [feedReveal, pins, combinedPins]);

    const hasAnyAction = !!actions && Object.keys(actions).length > 0;
    const status = !svgReady
        ? 'Trigger a contingency to see its N-1 network here, with the remedial actions pinned on it and the overflow graph of its analysis.'
        : geo.error ? `Overflow graph unavailable: ${geo.error}`
            : geo.loading ? 'Loading the overflow graph…' : null;
    const hint = svgReady && !status && !geo.graph
        ? (analysisLoading ? '⚙️ Processing analysis… its overflow graph will be drawn here.'
            : !hasAnyAction ? 'Run “Analyze & Suggest” to draw the overflow graph and pin the prioritised remedial actions here.' : null)
        : null;
    const popoverDetails = popover.popoverPin && actions ? actions[popover.popoverPin.id] : null;
    const popoverIndex = popover.popoverPin && actions ? Math.max(0, Object.keys(actions).indexOf(popover.popoverPin.id)) : 0;

    return (
        <div data-testid="overflow-geo-view" style={{
            position: 'absolute', inset: 0, background: colors.diagramSurface, display: visible ? 'block' : 'none',
        }}>
            <div
                ref={containerRef}
                className={`svg-container nad-action-overview-container nad-overflow-geo-container${geo.graph ? ' nad-hide-vl-labels' : ''}`}
                style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}
            />
            <BranchLabelLayer
                containerRef={containerRef}
                diagram={geo.labelDiagram}
                metaIndex={n1MetaIndex}
                mode="delta"
                metric="p"
                monitoringFactor={monitoringFactor}
                displayName={displayName}
                values={values}
            />
            {svgReady && (
                <OverflowGeoLayersPanel
                    graph={geo.graph ? {
                        layers: geo.graph.layers, ticked: geo.tickedKeys, onToggle: geo.toggleLayer, onAll: geo.toggleAll,
                        threshold: geo.threshold, maxReport: geo.maxReport, onThreshold: geo.setThreshold, unplaced: geo.unplaced,
                    } : null}
                    pinsEnabled={pinsEnabled}
                    pinsAvailable={hasAnyAction || (activeFilters.showUnsimulated && !!unsimulatedActionIds?.length)}
                    onPinsToggle={onPinsToggle ? togglePins : undefined}
                    pinCount={hasAnyAction ? pins.length : null}
                    unsimulatedPinCount={unsimulatedPins.length}
                    feedPinCount={feedPinCount}
                    showUnsimulated={activeFilters.showUnsimulated}
                    onShowUnsimulated={toggleUnsimulated}
                    combinedOnly={activeFilters.showCombinedOnly}
                    onCombinedOnly={toggleCombinedOnly}
                />
            )}
            {svgReady && visible && (
                <div data-testid="overview-controls" style={{
                    position: 'absolute', bottom: 12, left: 12, zIndex: 100,
                    display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start', pointerEvents: 'none',
                }}>
                    {isDetached && onToggleTie && (
                        <div style={{ pointerEvents: 'auto' }}>
                            <button
                                data-testid="overview-tie-button"
                                onClick={onToggleTie}
                                title={isTied
                                    ? 'Untie: pan/zoom and asset focus no longer mirror between this window and the main window'
                                    : 'Tie: pan/zoom and asset focus will be mirrored between this window and the main window\'s active tab'}
                                style={{
                                    ...controlButtonStyle, padding: '4px 10px', fontSize: 12,
                                    border: `1px solid ${isTied ? colors.brand : colors.border}`,
                                    backgroundColor: isTied ? colors.brandSoft : colors.surface,
                                    color: isTied ? colors.brand : colors.textSecondary,
                                }}
                            >
                                {isTied ? '\u{1F517} Tied' : '\u{26D3} Tie'}
                            </button>
                        </div>
                    )}
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center', pointerEvents: 'auto' }}>
                        <button onClick={handleZoomIn} title="Zoom In" style={controlButtonStyle}>+</button>
                        <button
                            onClick={handleReset}
                            title="Reset view to auto-fit (contingency + overloads + pins + overflow graph)"
                            style={{ ...controlButtonStyle, padding: '5px 14px', fontSize: 12 }}
                        >
                            {'🔍 Unzoom'}
                        </button>
                        <button onClick={handleZoomOut} title="Zoom Out" style={controlButtonStyle}>-</button>
                    </div>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center', position: 'relative', pointerEvents: 'auto' }}>
                        <InspectSearchField
                            tabId="overflow"
                            inspectQuery={inspectQuery}
                            onChangeQuery={(_, q) => setInspectQuery(q)}
                            filteredInspectables={filteredInspectables}
                            displayName={displayName}
                            placeholder="🔍 Focus asset..."
                            inputTestId="overview-inspect-input"
                            onSelect={focusEquipment}
                        />
                        {inspectQuery && (
                            <button
                                onClick={() => setInspectQuery('')}
                                style={{
                                    background: colors.danger, color: colors.textOnBrand, border: 'none', borderRadius: 4,
                                    padding: '4px 8px', cursor: 'pointer', fontSize: 12, boxShadow: '0 2px 5px rgba(0,0,0,0.15)',
                                }}
                                title="Clear"
                            >
                                X
                            </button>
                        )}
                    </div>
                </div>
            )}
            {(status || hint) && (
                <div data-testid="overflow-geo-status" style={{
                    position: 'absolute', left: '50%', zIndex: 30, maxWidth: '60%', textAlign: 'center', pointerEvents: 'none',
                    ...(status ? { top: '50%', transform: 'translate(-50%, -50%)' } : { top: space[2], transform: 'translateX(-50%)' }),
                    background: hint && analysisLoading ? colors.warningSoft : colors.surface,
                    color: hint && analysisLoading ? colors.warningText : colors.textSecondary,
                    padding: `${space[2]} ${space[3]}`, borderRadius: radius.md, border: `1px solid ${colors.border}`,
                    fontSize: text.sm, fontStyle: hint && !analysisLoading ? 'italic' : 'normal',
                }}>{status ?? hint}</div>
            )}
            {visible && popover.popoverPin && popoverDetails && (
                <ActionCardPopover
                    popoverRef={popover.popoverRef}
                    testId="action-overview-popover"
                    extraDataAttributes={{
                        'data-place-above': popover.popoverPin.placeAbove ? 'true' : 'false',
                        'data-horizontal-align': popover.popoverPin.horizontalAlign,
                    }}
                    actionId={popover.popoverPin.id}
                    details={popoverDetails}
                    index={popoverIndex}
                    style={{
                        ...computePopoverStyle(popover.popoverPin, popover.popoverViewport ?? undefined),
                        width: POPOVER_WIDTH, maxHeight: POPOVER_MAX_HEIGHT, overflowY: 'auto',
                    }}
                    linesOverloaded={overloadedLines}
                    monitoringFactor={monitoringFactor}
                    metaIndex={n1MetaIndex ?? null}
                    selectedActionIds={selectedActionIds}
                    rejectedActionIds={rejectedActionIds}
                    onActivateAction={id => { dismissPopover(); onActionSelect(id); }}
                    onActionFavorite={onActionFavorite}
                    onActionReject={onActionReject}
                    onClose={() => closePopover('close_button')}
                    displayName={displayName}
                />
            )}
        </div>
    );
};

export default React.memo(OverflowGeoView);

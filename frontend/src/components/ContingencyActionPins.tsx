// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import { useMemo, type RefObject } from 'react';
import type {
    ActionDetail, ActionOverviewFilters, FeedRevealState, MetadataIndex, UnsimulatedActionScoreInfo,
} from '../types';
import { NO_PINS, useActionPinLayer } from '../hooks/useActionPinLayer';
import { useOverviewPins } from '../hooks/useOverviewPins';
import type { OverflowPin } from '../utils/svg/overflowPinPayload';
import PinCardPopover from './PinCardPopover';

interface ContingencyActionPinsProps {
    /** The Contingency tab's diagram container (its MemoizedSvgContainer). */
    containerRef: RefObject<HTMLDivElement | null>;
    /** The N-1 `<svg>` mounted there: the pins go into it, again when it is replaced. */
    svg: unknown;
    /** The tab on screen (active, or detached). */
    visible: boolean;
    /** The operator's choice: the setting, or the tab's Pins switch. */
    enabled: boolean;
    actions?: Record<string, ActionDetail> | null;
    n1MetaIndex: MetadataIndex | null;
    monitoringFactor: number;
    filters?: ActionOverviewFilters;
    unsimulatedActionIds?: readonly string[];
    unsimulatedActionInfo?: Readonly<Record<string, UnsimulatedActionScoreInfo>>;
    feedReveal?: FeedRevealState;
    selectedActionIds?: Set<string>;
    rejectedActionIds?: Set<string>;
    overloadedLines: readonly string[];
    displayName?: (id: string) => string;
    onActionSelect: (actionId: string) => void;
    onActionFavorite?: (actionId: string) => void;
    onActionReject?: (actionId: string) => void;
    onPinPreview?: (actionId: string) => void;
    onPinDoubleClick?: (actionId: string, substation: string) => void;
    overflowPins?: readonly OverflowPin[];
    onSimulateUnsimulatedAction?: (actionId: string) => void;
}

/**
 * The action pins of Overflow Analysis & Actions' Geo view, on the
 * Contingency (N-1) tab when the operator wants them there: the same pins
 * (the shared filters, the feed's badges), the same gestures and card. The
 * network is not dimmed — the tab stays the contingency state. The canvas
 * gesture proxy does not draw them: they leave during a pan / zoom and come
 * back as it settles, as the value labels do.
 */
export default function ContingencyActionPins({
    containerRef, svg, visible, enabled, actions, n1MetaIndex, monitoringFactor, filters,
    unsimulatedActionIds, unsimulatedActionInfo, feedReveal, selectedActionIds, rejectedActionIds,
    overloadedLines, displayName, onActionSelect, onActionFavorite, onActionReject, onPinPreview,
    onPinDoubleClick, overflowPins, onSimulateUnsimulatedAction,
}: ContingencyActionPinsProps) {
    const { pins, combinedPins, unsimulatedPins } = useOverviewPins({
        actions, n1MetaIndex, monitoringFactor, filters, unsimulatedActionIds, unsimulatedActionInfo, displayName,
    });
    const shown = useMemo(
        () => (enabled ? { pins, combinedPins, unsimulatedPins } : NO_PINS),
        [enabled, pins, combinedPins, unsimulatedPins],
    );
    const popover = useActionPinLayer({
        tab: 'contingency', containerRef, svg, visible, shown, selectedActionIds, rejectedActionIds, feedReveal,
        onPinPreview, onActionSelect, onPinDoubleClick, overflowPins, onSimulateUnsimulatedAction,
    });
    if (!visible || !enabled) return null;
    return (
        <PinCardPopover
            popover={popover} actions={actions} overloadedLines={overloadedLines} monitoringFactor={monitoringFactor}
            metaIndex={n1MetaIndex} selectedActionIds={selectedActionIds} rejectedActionIds={rejectedActionIds}
            onActionSelect={onActionSelect} onActionFavorite={onActionFavorite} onActionReject={onActionReject}
            displayName={displayName}
        />
    );
}

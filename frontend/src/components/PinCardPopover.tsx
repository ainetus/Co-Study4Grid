// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

import type { ActionDetail, MetadataIndex } from '../types';
import type { PinPopoverState } from '../hooks/usePinPopover';
import { POPOVER_MAX_HEIGHT, POPOVER_WIDTH, computePopoverStyle } from '../utils/popoverPlacement';
import ActionCardPopover from './ActionCardPopover';

interface PinCardPopoverProps {
    popover: PinPopoverState;
    actions?: Record<string, ActionDetail> | null;
    overloadedLines: readonly string[];
    monitoringFactor: number;
    metaIndex: MetadataIndex | null;
    selectedActionIds?: Set<string>;
    rejectedActionIds?: Set<string>;
    /** The card activated: the action, on the Remedial action tab. */
    onActionSelect: (actionId: string) => void;
    onActionFavorite?: (actionId: string) => void;
    onActionReject?: (actionId: string) => void;
    displayName?: (id: string) => string;
}

/** The action card a clicked pin opens, next to it (`useActionPinLayer`'s popover). */
export default function PinCardPopover({
    popover, actions, overloadedLines, monitoringFactor, metaIndex, selectedActionIds, rejectedActionIds,
    onActionSelect, onActionFavorite, onActionReject, displayName,
}: PinCardPopoverProps) {
    const pin = popover.popoverPin;
    const details = pin && actions ? actions[pin.id] : null;
    if (!pin || !details || !actions) return null;
    return (
        <ActionCardPopover
            popoverRef={popover.popoverRef}
            testId="action-overview-popover"
            extraDataAttributes={{
                'data-place-above': pin.placeAbove ? 'true' : 'false',
                'data-horizontal-align': pin.horizontalAlign,
            }}
            actionId={pin.id}
            details={details}
            index={Math.max(0, Object.keys(actions).indexOf(pin.id))}
            style={{
                ...computePopoverStyle(pin, popover.popoverViewport ?? undefined),
                width: POPOVER_WIDTH, maxHeight: POPOVER_MAX_HEIGHT, overflowY: 'auto',
            }}
            linesOverloaded={overloadedLines}
            monitoringFactor={monitoringFactor}
            metaIndex={metaIndex}
            selectedActionIds={selectedActionIds}
            rejectedActionIds={rejectedActionIds}
            onActivateAction={id => { popover.dismiss(); onActionSelect(id); }}
            onActionFavorite={onActionFavorite}
            onActionReject={onActionReject}
            onClose={() => popover.close('close_button')}
            displayName={displayName}
        />
    );
}

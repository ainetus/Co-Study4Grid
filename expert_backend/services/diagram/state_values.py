# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0

"""What the diagrams read of a solved state of the network, each part once.

The diagrams of a contingency set its values beside the N state's, those of an
action beside the contingency's. Nothing changes N or a contingency once it is
solved, so the service keeps what was read of N and of the last contingency
(``DiagramMixin._n_state``, ``DiagramMixin._contingency_state``) instead of
reading it again for every diagram.

The state of an action is only read for its own diagrams: it is not kept.
"""
from __future__ import annotations

from collections.abc import Callable
from functools import cached_property
from typing import Any

from expert_backend.services.diagram.state_drawing import StateDrawing, read_state_drawing


class StateValues:
    """The values of ``variant_id``, read from ``network`` when first asked for.

    The network goes to the variant for the reading and comes back: the caller
    has no variant to look after. The values are shared, to be read only.
    """

    def __init__(self, service: Any, network: Any, variant_id: str) -> None:
        self._service = service
        self.network = network
        self.variant_id = variant_id

    @cached_property
    def drawing(self) -> StateDrawing:
        """What the state changes in the drawing of the network."""
        return self._read(read_state_drawing)

    @cached_property
    def flows(self) -> dict:
        """The flows of the branches (``flows.get_network_flows``)."""
        return self._read(self._service._get_network_flows)

    @cached_property
    def assets(self) -> dict:
        """The powers of the loads and generators (``flows.get_asset_flows``)."""
        return self._read(self._service._get_asset_flows)

    @cached_property
    def loading(self) -> dict[str, list[float | None]]:
        """The loading of each branch end (``overloads.get_branch_loading``)."""
        return self._read(self._service._get_branch_loading)

    def _read(self, reader: Callable[[Any], Any]) -> Any:
        working = self.network.get_working_variant_id()
        self.network.set_working_variant(self.variant_id)
        try:
            return reader(self.network)
        finally:
            self.network.set_working_variant(working)

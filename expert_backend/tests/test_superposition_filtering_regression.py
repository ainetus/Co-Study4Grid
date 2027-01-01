# Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
# This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
# If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
# you can obtain one at http://mozilla.org/MPL/2.0/.
# SPDX-License-Identifier: MPL-2.0
# This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import numpy as np
import pytest

from expert_backend.services.superposition import Monitoring


def test_superposition_max_rho_filtering_regression():
    """Heavily loaded lines (but not overloads) in the N state are NOT filtered
    out of an estimate's max_rho, even if they don't worsen. This was the bug
    where TRI.PY761 was hidden because it was at 91% in N."""
    monitoring = Monitoring(["LINE1", "LINE2"], None, ["LINE1", "LINE2"], rho_n=[0.91, 0.5],
                            lines_overloaded_ids=[1], monitoring_factor=0.95, worsening_threshold=0.02)
    result = monitoring.outcome(rho_before=np.array([0.92, 1.1]), rho=np.array([0.90, 0.80]))
    assert result["max_rho_line"] == "LINE1"
    assert result["max_rho"] == pytest.approx(0.90 * 0.95)

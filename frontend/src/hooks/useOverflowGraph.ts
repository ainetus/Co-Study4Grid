// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0

// The overflow graph as data (GET /api/overflow-graph) for the file an
// analysis built: the Geo view draws it, the SLD's N-1 sub-tab reads its
// reports. Read again for each file: none before an analysis, nothing
// without a file (pass null to read nothing).

import { useEffect, useState } from 'react';
import { api } from '../api';
import type { OverflowGraph } from '../types';
import { overflowFileOf } from '../utils/svg/overflowGeo';

export interface OverflowGraphFetch {
    graph: OverflowGraph | null;
    /** Why the graph could not be read. */
    error: string | null;
    /** A graph is expected (an overflow file exists) but not read yet. */
    loading: boolean;
}

export function useOverflowGraph(pdfUrl: string | null | undefined): OverflowGraphFetch {
    const file = overflowFileOf(pdfUrl);
    const [fetched, setFetched] = useState<{ file: string; graph: OverflowGraph | null; error: string | null } | null>(null);
    const graph = file && fetched?.file === file ? fetched.graph : null;
    const error = file && fetched?.file === file ? fetched.error : null;

    useEffect(() => {
        if (!file) return;
        let cancelled = false;
        api.getOverflowGraph(file).then(
            g => { if (!cancelled) setFetched({ file, graph: g, error: null }); },
            (e: unknown) => {
                if (!cancelled) setFetched({ file, graph: null, error: e instanceof Error ? e.message : String(e) });
            },
        );
        return () => { cancelled = true; };
    }, [file]);

    return { graph, error, loading: !!file && !graph && !error };
}

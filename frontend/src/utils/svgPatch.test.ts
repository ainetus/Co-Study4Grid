// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import { describe, it, expect } from 'vitest';
import { patchDiagramFields, cloneBaseSvg, applyPatchToClone } from './svgPatch';
import { buildMetadataIndex } from './svg/metadataIndex';
import type { DiagramPatch, MetadataIndex, EdgeMeta } from '../types';

//
// Synthetic SVG fixture — mirrors the structure pypowsybl emits for a
// small NAD with two lines (A, B) and one set of edge-info labels per
// terminal. Just enough structure to exercise the patch module:
//   - element IDs on edges and edge-info wrappers
//   - <text> children inside the edge-info so we can assert the label
//     swap happened.
//
const buildBaseSvg = (): SVGSVGElement => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
            <g id="nad-l-LINE_A"><path d="M0 0 L10 10" stroke="#000"/></g>
            <g id="nad-l-LINE_B"><path d="M0 10 L10 20" stroke="#000"/></g>
            <g id="nad-ei-LINE_A-1"><text>111</text></g>
            <g id="nad-ei-LINE_A-2"><text>-111</text></g>
            <g id="nad-ei-LINE_B-1"><text>222</text></g>
            <g id="nad-ei-LINE_B-2"><text>-222</text></g>
        </svg>`,
        'image/svg+xml',
    );
    return doc.documentElement as unknown as SVGSVGElement;
};

const buildMetaIndex = (): MetadataIndex => {
    const edgeA: EdgeMeta = {
        equipmentId: 'LINE_A',
        svgId: 'nad-l-LINE_A',
        node1: 'VL_1',
        node2: 'VL_2',
        edgeInfo1: { svgId: 'nad-ei-LINE_A-1' },
        edgeInfo2: { svgId: 'nad-ei-LINE_A-2' },
    };
    const edgeB: EdgeMeta = {
        equipmentId: 'LINE_B',
        svgId: 'nad-l-LINE_B',
        node1: 'VL_2',
        node2: 'VL_3',
        edgeInfo1: { svgId: 'nad-ei-LINE_B-1' },
        edgeInfo2: { svgId: 'nad-ei-LINE_B-2' },
    };
    return {
        nodesByEquipmentId: new Map(),
        nodesBySvgId: new Map(),
        edgesByEquipmentId: new Map([
            ['LINE_A', edgeA],
            ['LINE_B', edgeB],
        ]),
        edgesByNode: new Map(),
    };
};

const emptyAbsoluteFlows = (overrides: Record<string, number> = {}) => ({
    p1: { ...overrides },
    p2: {},
    q1: {},
    q2: {},
    vl1: {},
    vl2: {},
});

describe('cloneBaseSvg', () => {
    it('returns an independent copy — mutating the clone does not touch the source', () => {
        const base = buildBaseSvg();
        const baseAEl = base.querySelector('#nad-l-LINE_A')!;
        expect(baseAEl.classList.contains('nad-disconnected')).toBe(false);

        const clone = cloneBaseSvg(base);
        clone.querySelector('#nad-l-LINE_A')!.classList.add('nad-disconnected');

        expect(baseAEl.classList.contains('nad-disconnected')).toBe(false);
    });

    it('leaves the Contingency tab\'s action pins behind: the action diagram has none', () => {
        const base = buildBaseSvg();
        const layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        layer.setAttribute('class', 'nad-action-overview-pins');
        base.appendChild(layer);
        expect(cloneBaseSvg(base).querySelector('.nad-action-overview-pins')).toBeNull();
        expect(base.querySelector('.nad-action-overview-pins')).not.toBeNull();
    });

    it('drops the Loading / Impacts decoration of the N tab so the patch starts from MW labels', () => {
        const base = buildBaseSvg();
        base.querySelector('#nad-l-LINE_A')!.classList.add('nad-loading-over');
        const label = base.querySelector('#nad-ei-LINE_A-1 text')!;
        label.setAttribute('data-original-text', '111');
        label.textContent = '97%';

        const clone = cloneBaseSvg(base);

        expect(clone.querySelector('#nad-l-LINE_A')!.classList.contains('nad-loading-over')).toBe(false);
        expect(clone.querySelector('#nad-ei-LINE_A-1 text')!.textContent).toBe('111');
        expect(clone.querySelector('[data-original-text]')).toBeNull();
        expect(label.textContent).toBe('97%');
    });
});

describe('patchDiagramFields', () => {
    it("carries every data field of the patch onto the patched diagram, the Loading view's included", () => {
        const patch: DiagramPatch = {
            patchable: true,
            lf_converged: true,
            lf_status: 'CONVERGED',
            lines_overloaded: ['L1'],
            lines_overloaded_rho: [1.09],
            lines_overloaded_rho_before: [0.7],
            flow_deltas: { L1: { delta: 270, category: 'positive' } },
            reactive_flow_deltas: {},
            asset_deltas: {},
            branch_loading: { L1: [null, 109.1] },
            loading_deltas: { L1: { delta: 40.2, category: 'positive' } },
        };
        expect(patchDiagramFields(patch)).toEqual({
            lines_overloaded: ['L1'],
            lines_overloaded_rho: [1.09],
            lines_overloaded_rho_before: [0.7],
            flow_deltas: { L1: { delta: 270, category: 'positive' } },
            reactive_flow_deltas: {},
            asset_deltas: {},
            branch_loading: { L1: [null, 109.1] },
            loading_deltas: { L1: { delta: 40.2, category: 'positive' } },
            lf_converged: true,
            lf_status: 'CONVERGED',
        });
    });
});

describe('applyPatchToClone', () => {
    it('marks disconnected edges with .nad-disconnected', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        const patch: DiagramPatch = {
            patchable: true,
            contingency_id: 'LINE_A',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: ['LINE_A'],
            absolute_flows: emptyAbsoluteFlows(),
        };

        const clone = cloneBaseSvg(base);
        const { svgElement } = applyPatchToClone(clone, meta, patch);

        expect(svgElement.querySelector('#nad-l-LINE_A')!.classList.contains('nad-disconnected')).toBe(true);
        expect(svgElement.querySelector('#nad-l-LINE_B')!.classList.contains('nad-disconnected')).toBe(false);
    });

    it('overwrites absolute flow labels on both terminals and backs up originals', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        const patch: DiagramPatch = {
            patchable: true,
            contingency_id: 'LINE_A',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: [],
            absolute_flows: {
                p1: { LINE_B: 350 },
                p2: { LINE_B: -348 },
                q1: {},
                q2: {},
                vl1: {},
                vl2: {},
            },
        };

        const clone = cloneBaseSvg(base);
        applyPatchToClone(clone, meta, patch);

        const t1 = clone.querySelector('#nad-ei-LINE_B-1 text')!;
        const t2 = clone.querySelector('#nad-ei-LINE_B-2 text')!;
        expect(t1.textContent).toBe('350');
        expect(t2.textContent).toBe('-348');
        expect(t1.getAttribute('data-patched-flow')).toBe('222');
        expect(t2.getAttribute('data-patched-flow')).toBe('-222');

        // LINE_A text should be untouched by the patch.
        expect(clone.querySelector('#nad-ei-LINE_A-1 text')!.textContent).toBe('111');
    });

    it('is idempotent: re-applying a different patch restores then re-writes', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        const first: DiagramPatch = {
            patchable: true,
            contingency_id: 'LINE_A',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: ['LINE_A'],
            absolute_flows: {
                p1: { LINE_B: 350 },
                p2: {}, q1: {}, q2: {}, vl1: {}, vl2: {},
            },
        };
        const second: DiagramPatch = {
            patchable: true,
            contingency_id: 'LINE_B',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: ['LINE_B'],
            absolute_flows: {
                p1: { LINE_A: 50 },
                p2: {}, q1: {}, q2: {}, vl1: {}, vl2: {},
            },
        };

        const clone = cloneBaseSvg(base);
        applyPatchToClone(clone, meta, first);
        applyPatchToClone(clone, meta, second);

        // Only LINE_B is marked disconnected after the second patch.
        expect(clone.querySelector('#nad-l-LINE_A')!.classList.contains('nad-disconnected')).toBe(false);
        expect(clone.querySelector('#nad-l-LINE_B')!.classList.contains('nad-disconnected')).toBe(true);

        // LINE_B edge-info label restored to its original before the
        // second patch; LINE_A edge-info label now overwritten.
        expect(clone.querySelector('#nad-ei-LINE_B-1 text')!.textContent).toBe('222');
        expect(clone.querySelector('#nad-ei-LINE_A-1 text')!.textContent).toBe('50');
    });

    it('is a no-op when patchable is false (caller is expected to fall back)', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        const patch: DiagramPatch = {
            patchable: false,
            reason: 'switch_state_changed',
            action_id: 'ACT_X',
            lf_converged: true,
            lf_status: 'CONVERGED',
        };

        const clone = cloneBaseSvg(base);
        const before = clone.outerHTML;
        applyPatchToClone(clone, meta, patch);
        expect(clone.outerHTML).toBe(before);
    });

    it('splices a VL node subtree and rewrites the sub-diagram id to the main svgId', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        // Main diagram has this VL under svgId `nad-vl-VL_1`.
        const vlNode = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        vlNode.setAttribute('id', 'nad-vl-VL_1');
        vlNode.innerHTML = '<circle r="5" data-version="base"/>';
        base.appendChild(vlNode);
        meta.nodesByEquipmentId.set('VL_1', {
            equipmentId: 'VL_1',
            svgId: 'nad-vl-VL_1',
            x: 0,
            y: 0,
        });

        // Backend emits the fragment with the SUB-diagram's svgId
        // (`nad-vl-0`). The splice must rewrite it to the main
        // svgId so later idMap lookups (halo clone, delta visuals)
        // keep working.
        const patch: DiagramPatch = {
            patchable: true,
            action_id: 'node_merging_VL_1',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: [],
            absolute_flows: emptyAbsoluteFlows(),
            vl_subtrees: {
                VL_1: {
                    node_svg: '<g id="nad-vl-0"><circle r="10" data-version="patched"/></g>',
                    node_sub_svg_id: 'nad-vl-0',
                },
            },
        };

        const clone = cloneBaseSvg(base);
        applyPatchToClone(clone, meta, patch);

        // Patched element is now under the MAIN svgId, not the sub svgId.
        const patched = clone.querySelector('#nad-vl-VL_1 circle');
        expect(patched).not.toBeNull();
        expect(patched!.getAttribute('data-version')).toBe('patched');
        expect(patched!.getAttribute('r')).toBe('10');

        // The sub-diagram svgId MUST NOT leak into the final DOM.
        expect(clone.querySelector('#nad-vl-0')).toBeNull();

        // Base stays pristine — clone happens before splice.
        const baseCircle = base.querySelector('#nad-vl-VL_1 circle')!;
        expect(baseCircle.getAttribute('data-version')).toBe('base');
    });

    it('splices edge fragments with their sub-diagram ids rewritten to main edge svgIds', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        // Base has LINE_A at nad-l-LINE_A (from buildMetaIndex fixture).
        const patch: DiagramPatch = {
            patchable: true,
            action_id: 'coupling_VL_1',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: [],
            absolute_flows: emptyAbsoluteFlows(),
            vl_subtrees: {
                VL_1: {
                    node_svg: '<g id="nad-vl-0"><circle r="7"/></g>',
                    node_sub_svg_id: 'nad-vl-0',
                    edge_fragments: {
                        LINE_A: {
                            svg: '<g id="nad-l-sub-0"><path d="M0 0 L100 100" data-source="patched"/></g>',
                            sub_svg_id: 'nad-l-sub-0',
                        },
                    },
                },
            },
        };
        // Register the VL so the splice finds it.
        meta.nodesByEquipmentId.set('VL_1', {
            equipmentId: 'VL_1',
            svgId: 'nad-vl-0-base',
            x: 0,
            y: 0,
        });
        // And add a node with that main svgId to the base so the splice
        // has something to replace.
        const vlNode = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        vlNode.setAttribute('id', 'nad-vl-0-base');
        base.appendChild(vlNode);

        const clone = cloneBaseSvg(base);
        applyPatchToClone(clone, meta, patch);

        // LINE_A's edge is now under the MAIN edge svgId (nad-l-LINE_A),
        // not the sub-diagram id.
        const patchedEdge = clone.querySelector('#nad-l-LINE_A path');
        expect(patchedEdge).not.toBeNull();
        expect(patchedEdge!.getAttribute('data-source')).toBe('patched');
        expect(clone.querySelector('#nad-l-sub-0')).toBeNull();
    });

    it('is a no-op for vl_subtrees entries whose target svgId is missing from the clone', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        const patch: DiagramPatch = {
            patchable: true,
            action_id: 'ghost_vl_action',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: [],
            absolute_flows: emptyAbsoluteFlows(),
            vl_subtrees: {
                GHOST_VL: {
                    node_svg: '<g id="nad-vl-0"><circle r="1"/></g>',
                    node_sub_svg_id: 'nad-vl-0',
                },
            },
        };

        const clone = cloneBaseSvg(base);
        expect(() => applyPatchToClone(clone, meta, patch)).not.toThrow();
    });

    it('splices multiple VLs in a single patch call', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        // Two VLs with distinct main svgIds.
        for (const [vl, svgId, ver] of [
            ['VL_A', 'nad-vl-10', 'A'],
            ['VL_B', 'nad-vl-11', 'B'],
        ] as const) {
            const el = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            el.setAttribute('id', svgId);
            el.innerHTML = `<circle r="1" data-version="base-${ver}"/>`;
            base.appendChild(el);
            meta.nodesByEquipmentId.set(vl, { equipmentId: vl, svgId, x: 0, y: 0 });
        }

        const patch: DiagramPatch = {
            patchable: true,
            action_id: 'multi_vl_coupling',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: [],
            absolute_flows: emptyAbsoluteFlows(),
            vl_subtrees: {
                VL_A: {
                    node_svg: '<g id="nad-vl-0"><circle r="3" data-version="patched-A"/></g>',
                    node_sub_svg_id: 'nad-vl-0',
                },
                VL_B: {
                    node_svg: '<g id="nad-vl-0"><circle r="4" data-version="patched-B"/></g>',
                    node_sub_svg_id: 'nad-vl-0',
                },
            },
        };

        const clone = cloneBaseSvg(base);
        applyPatchToClone(clone, meta, patch);

        // Each VL lands under its OWN main svgId despite the two
        // fragments sharing `nad-vl-0` in their sub-diagrams.
        expect(clone.querySelector('#nad-vl-10 circle')!.getAttribute('data-version')).toBe('patched-A');
        expect(clone.querySelector('#nad-vl-11 circle')!.getAttribute('data-version')).toBe('patched-B');
    });

    it('skips edge_fragments whose equipmentId is missing from the base metadata', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        const vlNode = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        vlNode.setAttribute('id', 'nad-vl-42');
        base.appendChild(vlNode);
        meta.nodesByEquipmentId.set('VL_X', { equipmentId: 'VL_X', svgId: 'nad-vl-42', x: 0, y: 0 });

        const patch: DiagramPatch = {
            patchable: true,
            action_id: 'coupling_VL_X',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: [],
            absolute_flows: emptyAbsoluteFlows(),
            vl_subtrees: {
                VL_X: {
                    node_svg: '<g id="nad-vl-0"/>',
                    node_sub_svg_id: 'nad-vl-0',
                    edge_fragments: {
                        GHOST_EDGE: { svg: '<g id="nad-l-99"/>', sub_svg_id: 'nad-l-99' },
                    },
                },
            },
        };
        const clone = cloneBaseSvg(base);
        // Must not throw and must not insert the ghost edge under
        // any id — the base had no matching edge.
        expect(() => applyPatchToClone(clone, meta, patch)).not.toThrow();
        expect(clone.querySelector('#nad-l-99')).toBeNull();
    });

    it('idempotency: re-applying the same vl_subtrees patch twice leaves the DOM identical', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        const vlNode = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        vlNode.setAttribute('id', 'nad-vl-77');
        vlNode.innerHTML = '<circle r="1"/>';
        base.appendChild(vlNode);
        meta.nodesByEquipmentId.set('VL_IDEM', { equipmentId: 'VL_IDEM', svgId: 'nad-vl-77', x: 0, y: 0 });

        const patch: DiagramPatch = {
            patchable: true,
            action_id: 'act',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: [],
            absolute_flows: emptyAbsoluteFlows(),
            vl_subtrees: {
                VL_IDEM: {
                    node_svg: '<g id="nad-vl-0"><circle r="5" data-v="x"/></g>',
                    node_sub_svg_id: 'nad-vl-0',
                },
            },
        };

        const clone = cloneBaseSvg(base);
        applyPatchToClone(clone, meta, patch);
        const html1 = clone.querySelector('#nad-vl-77')!.outerHTML;
        applyPatchToClone(clone, meta, patch);
        const html2 = clone.querySelector('#nad-vl-77')!.outerHTML;
        expect(html2).toBe(html1);
    });

    it('ignores unknown equipment ids in disconnected_edges without throwing', () => {
        const base = buildBaseSvg();
        const meta = buildMetaIndex();
        const patch: DiagramPatch = {
            patchable: true,
            contingency_id: 'GHOST_LINE',
            lf_converged: true,
            lf_status: 'CONVERGED',
            disconnected_edges: ['GHOST_LINE'],
            absolute_flows: emptyAbsoluteFlows(),
        };

        const clone = cloneBaseSvg(base);
        expect(() => applyPatchToClone(clone, meta, patch)).not.toThrow();
    });
});

//
// The shapes below are the ones pypowsybl 1.12+ emits (checked against the
// real library by expert_backend/tests/test_state_drawing.py): a patched
// clone has to read as the diagram it would draw of the target state.
//
const OUT = 'class="nad-active nad-arrow-out" d="M-10 10 H10 L0 -10z"';
const IN = 'class="nad-active nad-arrow-in" d="M-10 -10 H10 L0 10z"';
const info = (id: string, arrow: string, value: string) =>
    `<g id="${id}" transform="translate(5,5)"><path transform="rotate(90)" ${arrow}/><text>${value}</text></g>`;

const NAD = `<svg xmlns="http://www.w3.org/2000/svg">
    <g class="nad-vl-nodes">
        <g id="0" transform="translate(0,0)" class="nad-vl300to500">
            <circle r="27.50" id="1" class="nad-bus-0 nad-busnode nad-overvoltage"/>
        </g>
        <g id="2" transform="translate(9,9)" class="nad-vl180to300">
            <circle r="27.50" id="3" class="nad-bus-0 nad-busnode"/>
        </g>
    </g>
    <g class="nad-branch-edges">
        <g id="10"><polyline class="nad-edge-path half1"/><polyline class="nad-edge-path half2"/></g>
        <g id="11" class="nad-disconnected">
            <polyline class="nad-disconnected nad-edge-path"/><polyline class="nad-disconnected nad-edge-path"/>
        </g>
        <g id="12"><polyline class="nad-edge-path half1"/><polyline class="nad-edge-path half2"/>
            <g><circle class="nad-winding w1"/><circle class="nad-winding w2"/><path class="nad-pst-arrow"/></g>
        </g>
        <g id="13" class="nad-hvdc-edge"><polyline class="nad-edge-path half1"/><polyline class="nad-edge-path half2"/>
            <g><polyline class="nad-hvdc"/></g>
        </g>
    </g>
    <g class="nad-3wt-edges"><g id="14" class="nad-disconnected"><polyline class="nad-disconnected"/></g></g>
    <g class="nad-edge-infos">
        ${info('20', OUT, '1,305')}${info('21', IN, '-1,297')}${info('24', OUT, '30')}${info('25', IN, '-30')}
        ${info('26', OUT, '100')}${info('27', IN, '-98')}
    </g>
</svg>`;

const NAD_METADATA = {
    nodes: [{ equipmentId: 'VL_A', svgId: '0', x: 0, y: 0 }, { equipmentId: 'VL_B', svgId: '2', x: 9, y: 9 }],
    busNodes: [{ equipmentId: 'VL_A_0', svgId: '1' }, { equipmentId: 'VL_B_0', svgId: '3' }],
    edges: [
        { equipmentId: 'LINE', svgId: '10', node1: '0', node2: '2', edgeInfo1: { svgId: '20' }, edgeInfo2: { svgId: '21' } },
        { equipmentId: 'OUT_OF_SERVICE', svgId: '11', node1: '0', node2: '2' },
        { equipmentId: 'PST', svgId: '12', node1: '0', node2: '2', edgeInfo1: { svgId: '24' }, edgeInfo2: { svgId: '25' } },
        { equipmentId: 'HVDC', svgId: '13', node1: '0', node2: '2', edgeInfo1: { svgId: '26' }, edgeInfo2: { svgId: '27' } },
    ],
};

describe('applyPatchToClone — as pypowsybl draws the target state', () => {
    const base = () => new DOMParser().parseFromString(NAD, 'image/svg+xml').documentElement as unknown as SVGSVGElement;
    const metaIndex = buildMetadataIndex(NAD_METADATA)!;
    const flows = (p1: Record<string, number>, p2: Record<string, number> = {}) => ({ ...emptyAbsoluteFlows(p1), p2 });
    const patchOf = (fields: Partial<DiagramPatch>): DiagramPatch => ({
        patchable: true, lf_converged: true, lf_status: 'CONVERGED', ...fields,
    });
    const el = (svg: SVGSVGElement, id: string) => svg.querySelector(`[id="${id}"]`)!;
    const flowAt = (svg: SVGSVGElement, id: string) => {
        const arrow = el(svg, id).querySelector('path')!;
        return [el(svg, id).querySelector('text')!.textContent, arrow.getAttribute('class'), arrow.getAttribute('d')];
    };
    const AS_OUT = ['nad-active nad-arrow-out', 'M-10 10 H10 L0 -10z'];
    const AS_IN = ['nad-active nad-arrow-in', 'M-10 -10 H10 L0 10z'];
    const openShapes = (svg: SVGSVGElement, id: string) =>
        [el(svg, id), ...el(svg, id).querySelectorAll('*')]
            .filter(e => e.classList.contains('nad-disconnected'))
            .map(e => e.getAttribute('class')!.replace(/ ?nad-(disconnected|edge-path|winding)/g, '').trim() || e.tagName);

    it('turns the arrow of a flow that reversed, and groups the thousands', () => {
        const svg = cloneBaseSvg(base());
        applyPatchToClone(svg, metaIndex, patchOf({ absolute_flows: flows({ LINE: -2101.4 }, { LINE: 2110.6 }) }));
        expect(flowAt(svg, '20')).toEqual(['-2,101', ...AS_IN]);
        expect(flowAt(svg, '21')).toEqual(['2,111', ...AS_OUT]);

        // A patch without this line: back to the base diagram's, arrow included.
        applyPatchToClone(svg, metaIndex, patchOf({ absolute_flows: flows({}) }));
        expect(flowAt(svg, '20')).toEqual(['1,305', ...AS_OUT]);
        expect(flowAt(svg, '21')).toEqual(['-1,297', ...AS_IN]);
    });

    it('reads a flow that rounds to nothing as 0', () => {
        const svg = cloneBaseSvg(base());
        applyPatchToClone(svg, metaIndex, patchOf({ absolute_flows: flows({ LINE: -0.3 }, { LINE: NaN }) }));
        expect(flowAt(svg, '20')).toEqual(['0', ...AS_IN]);
        expect(flowAt(svg, '21')).toEqual(['0', ...AS_OUT]);
    });

    it('dashes the open half alone of a branch open at one end, its flows kept', () => {
        const svg = cloneBaseSvg(base());
        applyPatchToClone(svg, metaIndex, patchOf({
            disconnected_edges: ['LINE', 'PST'],
            half_open_edges: { LINE: 1, PST: 2 },
            absolute_flows: flows({ LINE: 0, PST: 1 }, { LINE: 1.2, PST: 0 }),
        }));
        expect(openShapes(svg, '10')).toEqual(['half1']);
        expect(openShapes(svg, '12')).toEqual(['half2', 'w2', 'nad-pst-arrow']);
        expect(flowAt(svg, '21')[0]).toBe('1');
        expect(el(svg, '21').hasAttribute('display')).toBe(false);
    });

    it('dashes a branch open at both ends altogether, and writes no flow on one that has none', () => {
        const svg = cloneBaseSvg(base());
        applyPatchToClone(svg, metaIndex, patchOf({
            disconnected_edges: ['LINE', 'HVDC'], half_open_edges: {}, no_flow_edges: ['LINE', 'PST'],
            absolute_flows: flows({ LINE: 0, PST: 0, HVDC: 0 }, { LINE: 0, PST: 0, HVDC: 0 }),
        }));
        expect(openShapes(svg, '10')).toEqual(['g', 'half1', 'half2']);
        expect(openShapes(svg, '13')).toEqual(['nad-hvdc-edge', 'half1', 'half2', 'nad-hvdc']);
        ['20', '21', '24', '25'].forEach(id => {
            expect(el(svg, id).getAttribute('display')).toBe('none');
            expect(flowAt(svg, id)[0]).toBe('');
        });
        expect(el(svg, '26').hasAttribute('display')).toBe(false);
        expect(flowAt(svg, '26')).toEqual(['0', ...AS_OUT]);

        // Back in service.
        applyPatchToClone(svg, metaIndex, patchOf({ absolute_flows: flows({ LINE: 12 }, { LINE: -12 }) }));
        expect(openShapes(svg, '10')).toEqual([]);
        expect(el(svg, '20').hasAttribute('display')).toBe(false);
        expect(flowAt(svg, '21')).toEqual(['-12', ...AS_IN]);
    });

    it('leaves the 3-winding transformers, which no patch describes, as they are', () => {
        const svg = cloneBaseSvg(base());
        applyPatchToClone(svg, metaIndex, patchOf({ disconnected_edges: [], half_open_edges: {} }));
        expect(svg.querySelectorAll('.nad-3wt-edges .nad-disconnected')).toHaveLength(2);
        expect(openShapes(svg, '11')).toEqual([]);
    });

    it('moves the voltage flags to the buses of the target state', () => {
        const svg = cloneBaseSvg(base());
        applyPatchToClone(svg, metaIndex, patchOf({ voltage_alerts: { over: [], under: ['VL_B_0', 'ELSEWHERE_0'] } }));
        expect(el(svg, '1').getAttribute('class')).toBe('nad-bus-0 nad-busnode');
        expect(el(svg, '3').getAttribute('class')).toBe('nad-bus-0 nad-busnode nad-undervoltage');
    });

    describe('a redrawn substation', () => {
        // A focused diagram numbers its own elements: its `1`, `3`, `10` are not the main one's.
        const split = patchOf({
            absolute_flows: flows({ OUT_OF_SERVICE: 40 }, { OUT_OF_SERVICE: -40 }),
            voltage_alerts: { over: ['VL_A_7'], under: [] },
            vl_subtrees: {
                VL_A: {
                    node_svg: '<g id="10" transform="translate(0,0)"><circle r="27.50" id="1" class="nad-busnode"/>'
                        + '<path id="3" class="nad-busnode nad-overvoltage"/><path id="4"/></g>',
                    node_sub_svg_id: '10',
                    buses: { 1: 'VL_A_0', 3: 'VL_A_7' },
                    edge_fragments: {
                        LINE: { svg: '<g id="5"/>', sub_svg_id: '5', infos: [info('6', OUT, '7'), info('8', IN, '-7')] },
                        OUT_OF_SERVICE: {
                            svg: '<g id="2"><polyline class="nad-edge-path"/><polyline class="nad-edge-path"/>'
                                + '<g><circle cx="7" cy="8" r="20"/><circle cx="9" cy="8" r="20"/></g></g>',
                            sub_svg_id: '2',
                            infos: [info('0', OUT, '41'), info('11', IN, '-41')],
                        },
                    },
                },
            },
        });

        it('comes in under the ids of the main diagram, its buses findable by the next patch', () => {
            const svg = cloneBaseSvg(base());
            applyPatchToClone(svg, metaIndex, split);
            const ids = Array.from(svg.querySelectorAll('[id]'), e => e.id);
            expect(new Set(ids).size).toBe(ids.length);
            expect(el(svg, '12').querySelector('.half1')).not.toBeNull();
            expect(el(svg, '0').querySelectorAll('.nad-overvoltage')).toHaveLength(1);

            // The bus the base diagram does not have loses its flag, the other one takes it.
            applyPatchToClone(svg, metaIndex, patchOf({ voltage_alerts: { over: ['VL_A_0'], under: [] } }));
            expect(Array.from(el(svg, '0').children, e => e.classList.contains('nad-overvoltage'))).toEqual([true, false, false]);
        });

        it('brings the flows of a branch the base diagram has none on', () => {
            const svg = cloneBaseSvg(base());
            applyPatchToClone(svg, metaIndex, split);
            const { edgeInfo1, edgeInfo2 } = metaIndex.edgesByEquipmentId.get('OUT_OF_SERVICE')!;
            expect(flowAt(svg, edgeInfo1!.svgId)).toEqual(['40', ...AS_OUT]);
            expect(flowAt(svg, edgeInfo2!.svgId)).toEqual(['-40', ...AS_IN]);
            expect(el(svg, edgeInfo1!.svgId).parentElement!.getAttribute('class')).toBe('nad-edge-infos');
            // The ones it has stay in place.
            expect(flowAt(svg, '20')).toEqual(['1,305', ...AS_OUT]);
        });

        it('is drawn at the scale of an enlarged diagram', () => {
            const enlarged = base();
            enlarged.setAttribute('data-node-boost', '3.50');
            const svg = cloneBaseSvg(enlarged);
            applyPatchToClone(svg, metaIndex, split);
            const about = (x: number, y: number) => `translate(${x},${y}) scale(3.50) translate(${-x},${-y})`;
            expect(el(svg, '0').getAttribute('transform')).toBe(`translate(0,0) ${about(0, 0)}`);
            expect(el(svg, '11').querySelector('g')!.getAttribute('transform')!.trim()).toBe(about(7, 8));
            const { edgeInfo1 } = metaIndex.edgesByEquipmentId.get('OUT_OF_SERVICE')!;
            expect(el(svg, edgeInfo1!.svgId).getAttribute('transform')).toBe('translate(5,5) scale(3.50)');
        });
    });
});

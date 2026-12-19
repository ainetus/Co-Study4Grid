import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import AntennaNotice from './AntennaNotice';
import type { AntennaMeta } from '../types';

const baseMeta: AntennaMeta = {
    constraint_line_name: 'LINE_X',
    root_sub_name: 'SUB_ROOT',
    antenna_sub_names: ['S1', 'S2', 'S3'],
    n_subs: 3,
    total_prod_mw: 0,
    total_load_mw: 60,
    net_mw: -60,
    direction: 'consumer',
};

describe('AntennaNotice', () => {
    it('names the constraint line, the root and the pocket size', () => {
        render(<AntennaNotice meta={baseMeta} />);
        const notice = screen.getByTestId('antenna-notice');
        expect(notice).toHaveTextContent('LINE_X');
        expect(notice).toHaveTextContent('SUB_ROOT');
        expect(notice).toHaveTextContent('3');
        expect(notice).toHaveTextContent('S1, S2, S3');
    });

    it('describes a consumer pocket as load shedding / redispatch-up', () => {
        render(<AntennaNotice meta={baseMeta} />);
        expect(screen.getByTestId('antenna-notice')).toHaveTextContent(/load shedding/i);
    });

    it('describes a producer pocket as curtailment / redispatch-down', () => {
        render(<AntennaNotice meta={{ ...baseMeta, direction: 'producer', net_mw: 140 }} />);
        expect(screen.getByTestId('antenna-notice')).toHaveTextContent(/curtailment/i);
    });

    it('truncates a long pocket list with a "+N more" suffix', () => {
        const many = Array.from({ length: 10 }, (_, i) => `Sub${i}`);
        render(<AntennaNotice meta={{ ...baseMeta, antenna_sub_names: many, n_subs: 10 }} />);
        expect(screen.getByTestId('antenna-notice')).toHaveTextContent('+4 more');
    });

    describe('with the study display names', () => {
        // The recommender reports the pocket by id: the BATZEL61REICH case on
        // pypsa_eur_fr225_400 printed relation_9259308_c-225 and VL_… ids.
        const meta: AntennaMeta = {
            ...baseMeta,
            constraint_line_name: 'relation_9259308_c-225',
            root_sub_name: 'VL_virtual_relation_9259308_b_1-225',
            antenna_sub_names: ['VL_way_146402374-225', 'VL_way_82130902-225', 'VL_UNNAMED'],
        };
        const names: Record<string, string> = {
            'relation_9259308_c-225': 'BATZEL61MARL6 côté BATZENDORF',
            'VL_virtual_relation_9259308_b_1-225': 'Piquage BATZENDORF / DETTWILLER / MARLENHEIM 225kV',
            'VL_way_146402374-225': 'BATZENDORF 225kV',
            'VL_way_82130902-225': 'HAGUENAU 225kV',
        };
        const displayName = (id: string) => names[id] ?? id;

        it('reads the line, the feeding substation and the pocket by name', () => {
            render(<AntennaNotice meta={meta} displayName={displayName} />);
            const notice = screen.getByTestId('antenna-notice');
            expect(notice).toHaveTextContent('Disconnecting the overloaded line BATZEL61MARL6 côté BATZENDORF isolates');
            expect(notice).toHaveTextContent('fed from Piquage BATZENDORF / DETTWILLER / MARLENHEIM 225kV.');
            expect(notice).toHaveTextContent('Pocket: BATZENDORF 225kV, HAGUENAU 225kV, VL_UNNAMED ·');
            expect(notice).not.toHaveTextContent('relation_9259308_c-225');
            expect(notice).not.toHaveTextContent('VL_way_146402374-225');
        });

        it('keeps each id on hover, and none where the id is what shows', () => {
            render(<AntennaNotice meta={meta} displayName={displayName} />);
            expect(screen.getByText('BATZEL61MARL6 côté BATZENDORF')).toHaveAttribute('title', 'relation_9259308_c-225');
            expect(screen.getByText('Piquage BATZENDORF / DETTWILLER / MARLENHEIM 225kV'))
                .toHaveAttribute('title', 'VL_virtual_relation_9259308_b_1-225');
            expect(screen.getByText('BATZENDORF 225kV')).toHaveAttribute('title', 'VL_way_146402374-225');
            expect(screen.getByText('VL_UNNAMED')).not.toHaveAttribute('title');
        });

        it('names the substations past the first six in the "+N more" tooltip', () => {
            const many = Array.from({ length: 8 }, (_, i) => `VL_${i}`);
            render(<AntennaNotice meta={{ ...meta, antenna_sub_names: many, n_subs: 8 }}
                displayName={id => id.replace('VL_', 'POSTE ')} />);
            const more = screen.getByText(/\+2 more/);
            expect(more).toHaveAttribute('title', 'POSTE 6\nPOSTE 7');
            expect(screen.getByTestId('antenna-notice')).toHaveTextContent('POSTE 0, POSTE 1, POSTE 2, POSTE 3, POSTE 4, POSTE 5 +2 more');
        });
    });
});

import type { AntennaMeta } from '../types';
import { colors, space, text, radius } from '../styles/tokens';
import { idTooltip } from '../utils/actionLabels';

interface AntennaNoticeProps {
    meta: AntennaMeta;
    /** The study's display names (the app's `nameMap`): the recommender
     *  reports the line and the substations by id. */
    displayName?: (id: string) => string;
}

const SHOWN_SUBS = 6;
const asIs = (id: string) => id;

/**
 * Banner shown when the contingency islands a radial ("antenne") pocket of
 * substations. In that case the overflow graph is a synthetic downstream graph
 * of the disconnected zone and the recommender only proposes injection actions
 * (load shedding / curtailment / redispatch) — topological actions are filtered
 * out because they cannot help an isolated pocket.
 *
 * The line and the substations read by their display names, each id on
 * hover; the substations past the first six are named in the "+N more"
 * tooltip.
 */
function AntennaNotice({ meta, displayName = asIs }: AntennaNoticeProps) {
    const subs = meta.antenna_sub_names || [];
    const shown = subs.slice(0, SHOWN_SUBS);
    const hidden = subs.slice(SHOWN_SUBS);
    const directionLabel = meta.direction === 'producer'
        ? 'net producer (export) — curtailment / redispatch-down'
        : 'net consumer (import) — load shedding / redispatch-up';

    return (
        <div
            role="status"
            data-testid="antenna-notice"
            style={{
                background: colors.warningSoft,
                border: `1px solid ${colors.warningBorder}`,
                color: colors.warningText,
                borderRadius: radius.md,
                padding: `${space[2]} ${space[3]}`,
                margin: `${space[2]} 0`,
                fontSize: text.sm,
                lineHeight: 1.4,
            }}
        >
            <div style={{ fontWeight: 600, marginBottom: space.half }}>
                ⚠ Islanded radial pocket — injection actions only
            </div>
            <div>
                Disconnecting the overloaded line{' '}
                <strong title={idTooltip(meta.constraint_line_name, displayName)}>
                    {displayName(meta.constraint_line_name)}
                </strong> isolates a
                radial pocket of <strong>{meta.n_subs}</strong> substation{meta.n_subs > 1 ? 's' : ''} fed
                from <strong title={idTooltip(meta.root_sub_name, displayName)}>{displayName(meta.root_sub_name)}</strong>.
                Topological actions can't help an isolated zone,
                so only load shedding, curtailment and redispatch are suggested.
            </div>
            <div style={{ marginTop: space.half, color: colors.textSecondary }}>
                Pocket:{' '}
                {shown.map((sub, i) => (
                    <span key={`${i}-${sub}`}>
                        {i > 0 && ', '}
                        <span title={idTooltip(sub, displayName)}>{displayName(sub)}</span>
                    </span>
                ))}
                {hidden.length > 0 && (
                    <span title={hidden.map(displayName).join('\n')}> +{hidden.length} more</span>
                )}
                {' '}· {directionLabel} ({meta.net_mw} MW net).
            </div>
        </div>
    );
}

export default AntennaNotice;

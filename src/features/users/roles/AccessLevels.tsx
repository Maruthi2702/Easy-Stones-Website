import React, { useMemo, useState } from 'react';
import { FEATURES, LEVEL_HINTS, LEVEL_LABELS, featuresOnCard, levelFromPermissions, levelsOffered, withLevel } from '../../../utils/accessLevels';
import { PAGE_PERMISSIONS } from './pagePermissions';
import { reachFor, seesLabel } from '../userList/personSummary';
import type { Loose } from '../../../types/records';
import type { AccessFeature, HeldLevel } from '../../../utils/accessLevels';

type Change = (change: (prev: string[]) => string[]) => void;

export type LevelRowProps = {
    feature: AccessFeature;
    permissions: string[];
    canEdit: boolean;
    onChange: Change;
};

/** One feature's level: Off / Own / My people / My locations / Everyone, as one row of buttons. */
export function LevelRow({ feature, permissions, canEdit, onChange }: LevelRowProps) {
    const held = levelFromPermissions(permissions, feature.id);
    const offered = levelsOffered(feature);
    const pick = (level: HeldLevel) => { if (canEdit && level !== held) onChange((prev) => withLevel(prev, feature.id, level)); };
    return (
        <div className="level-row">
            <div className="level-row-text">
                <span className="level-row-label" id={`level-${feature.id}`}>{feature.label}</span>
                {feature.note && <span className="level-row-note">{feature.note}</span>}
            </div>
            <div className="level-seg" role="radiogroup" aria-labelledby={`level-${feature.id}`}>
                {offered.map((level) => (
                    <button
                        key={level}
                        type="button"
                        role="radio"
                        aria-checked={held === level}
                        title={LEVEL_HINTS[level]}
                        disabled={!canEdit}
                        className={`level-seg-btn ${held === level ? 'on' : ''} ${level === 'none' ? 'off' : ''}`}
                        onClick={() => pick(level)}
                    >
                        {LEVEL_LABELS[level]}
                    </button>
                ))}
            </div>
        </div>
    );
}

export type AccessLevelsPanelProps = {
    roleName: string;
    permissions: string[];
    canEdit: boolean;
    onChange: Change;
    /** Everyone with this role, and the whole staff list, for "Try it on": whose work one of them would see. */
    holders?: { id: string; name: string; person: Loose }[];
    staff?: Loose[];
};

const COLUMNS: HeldLevel[] = ['none', 'own', 'people', 'locations', 'everyone'];

/**
 * Roles & Permissions → "Whose work they see": every people feature's level for this role as one grid (a column per
 * level, so the choices line up), with "Try it on" counting whose work one person with this role would see under the
 * levels on screen, before anything is saved. A feature added to FEATURES shows here with no change to this screen.
 * On a phone each feature is a row of buttons instead (LevelRow).
 */
export function AccessLevelsPanel({ roleName, permissions, canEdit, onChange, holders = [], staff = [] }: AccessLevelsPanelProps) {
    const cards = [...new Set(FEATURES.map((f) => f.card))];
    const [tryId, setTryId] = useState('');
    const tryOn = holders.find((h) => h.id === tryId) || holders[0];
    const reach = useMemo(() => (tryOn ? new Map(reachFor(tryOn.person, permissions, staff).map((r) => [r.id, r])) : null), [tryOn, permissions, staff]);
    const pick = (f: AccessFeature, level: HeldLevel) => { if (canEdit) onChange((prev) => withLevel(prev, f.id, level)); };
    return (
        <section className="access-levels-panel" aria-labelledby="access-levels-title">
            <div className="access-levels-head">
                <div>
                    <h4 id="access-levels-title">Whose work {roleName} sees</h4>
                    <p className="subtitle">
                        <strong>My people</strong> is everyone below them in Reports to. <strong>My locations</strong> is everyone at their
                        locations. Daily Report, Payments, Deliveries, Check-In Log, Team Files and Holds go by the person’s Locations instead.
                    </p>
                </div>
                {holders.length > 0 && (
                    <label className="try-on">
                        <span>Try it on</span>
                        <select value={tryOn?.id || ''} onChange={(e) => setTryId(e.target.value)} aria-label={`Count whose work one ${roleName} would see`}>
                            {holders.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                        </select>
                    </label>
                )}
            </div>

            <table className="levels-grid">
                <thead>
                    <tr>
                        <th scope="col">Feature</th>
                        {COLUMNS.map((l) => <th key={l} scope="col" title={LEVEL_HINTS[l]}>{LEVEL_LABELS[l]}</th>)}
                        {reach && <th scope="col" className="levels-sees">{tryOn!.name.split(' ')[0]} sees</th>}
                    </tr>
                </thead>
                {cards.map((card) => (
                    <tbody key={card}>
                        <tr className="levels-card-row"><th colSpan={COLUMNS.length + (reach ? 2 : 1)} scope="rowgroup">{PAGE_PERMISSIONS.find((p) => p.id === card)?.page || card}</th></tr>
                        {featuresOnCard(card).map((f) => {
                            const held = levelFromPermissions(permissions, f.id);
                            const offered = levelsOffered(f);
                            const r = reach?.get(f.id);
                            return (
                                <tr key={f.id}>
                                    <th scope="row">
                                        <span className="level-row-label">{f.label}</span>
                                        {f.note && <span className="level-row-note">{f.note}</span>}
                                    </th>
                                    {COLUMNS.map((l) => (
                                        <td key={l}>
                                            {offered.includes(l) ? (
                                                <button
                                                    type="button"
                                                    role="radio"
                                                    aria-checked={held === l}
                                                    aria-label={`${f.label}: ${LEVEL_LABELS[l]}`}
                                                    title={LEVEL_HINTS[l]}
                                                    disabled={!canEdit}
                                                    className={`level-dot ${held === l ? 'on' : ''}`}
                                                    onClick={() => pick(f, l)}
                                                />
                                            ) : <span className="level-na" aria-hidden="true">–</span>}
                                        </td>
                                    ))}
                                    {reach && <td className={`levels-sees ${r?.sees === null ? 'off' : ''}`}>{r ? seesLabel(r) : ''}</td>}
                                </tr>
                            );
                        })}
                    </tbody>
                ))}
            </table>

            <div className="levels-rows">
                {cards.map((card) => (
                    <div key={card} className="access-levels-group">
                        <div className="access-levels-card">{PAGE_PERMISSIONS.find((p) => p.id === card)?.page || card}</div>
                        {featuresOnCard(card).map((f) => <LevelRow key={f.id} feature={f} permissions={permissions} canEdit={canEdit} onChange={onChange} />)}
                    </div>
                ))}
            </div>
        </section>
    );
}

/** A card's summary pills for its levels ("See: My locations"), leaving out a feature that is off or at its own-work start. */
export function levelPills(cardId: string, permissions: string[]) {
    return featuresOnCard(cardId)
        .map((f) => ({ feature: f, level: levelFromPermissions(permissions, f.id) }))
        .filter(({ feature, level }) => level !== 'none' && !(feature.base === 'own' && level === 'own'))
        .map(({ feature, level }) => ({ key: feature.id, label: `${feature.short}: ${LEVEL_LABELS[level]}` }));
}

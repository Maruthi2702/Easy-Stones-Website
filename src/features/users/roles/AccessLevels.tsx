import React from 'react';
import { FEATURES, LEVEL_HINTS, LEVEL_LABELS, featuresOnCard, levelFromPermissions, levelsOffered, withLevel } from '../../../utils/accessLevels';
import { PAGE_PERMISSIONS } from './pagePermissions';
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
};

/**
 * Roles & Permissions → "Whose work they see": every people feature's level for this role, grouped by the card it
 * belongs to (src/utils/accessLevels.ts). A feature added to FEATURES shows here with no change to this screen.
 */
export function AccessLevelsPanel({ roleName, permissions, canEdit, onChange }: AccessLevelsPanelProps) {
    const cards = [...new Set(FEATURES.map((f) => f.card))];
    return (
        <section className="access-levels-panel" aria-labelledby="access-levels-title">
            <div className="access-levels-head">
                <h4 id="access-levels-title">Whose work {roleName} sees</h4>
                <p className="subtitle">
                    <strong>My people</strong> is everyone below them in Reports to. <strong>My locations</strong> is everyone at their
                    locations. Daily Report, Payments, Deliveries, Check-In Log, Team Files and Holds go by the person’s Locations instead.
                </p>
            </div>
            {cards.map((card) => (
                <div key={card} className="access-levels-group">
                    <div className="access-levels-card">{PAGE_PERMISSIONS.find((p) => p.id === card)?.page || card}</div>
                    {featuresOnCard(card).map((f) => <LevelRow key={f.id} feature={f} permissions={permissions} canEdit={canEdit} onChange={onChange} />)}
                </div>
            ))}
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

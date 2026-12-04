import { ArrowDown, Check, Minus } from 'lucide-react';
import type { PaceChip } from '../../../utils/goalsView';

/**
 * The status under a goal bar: an icon and words, never colour alone, and how many points ahead of or behind the
 * pace mark the rep is (rules: paceChip in src/utils/goalsView.ts).
 */
const ICON = { check: Check, down: ArrowDown, dash: Minus } as const;

export default function StatusChip({ chip }: { chip: PaceChip }) {
    const Icon = ICON[chip.icon];
    return <span className={`gl-chip gl-chip--${chip.tone}`}><Icon size={12} strokeWidth={2.6} aria-hidden="true" />{chip.text}</span>;
}

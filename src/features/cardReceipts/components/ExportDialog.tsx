import { useState } from 'react';
import FormModal from '../../../components/shared/form/FormModal';
import { FormSection, FormField, FormPicker } from '../../../components/shared/form/FormControls';
import { BANK_FILTERS, monthLabel, rangeLabel } from '../../../utils/cardReceipts';
import {
  allMonthsAllowed, exportBank, exportFileName, exportPeriodKey, pdfAllowed, showMonths, startingChoice, statementOptionLabel, thisMonthAllowed,
  type ExportChoice, type ExportFormat, type ExportMonths
} from '../../../utils/cardReceiptsExport';
import type { StatementScope } from '../../../utils/statementScope';

/**
 * Export… (2026-11-23): Card, Period and Format in one small pop-up, in place of
 * a menu item for every mix. Design: claude.ai artifact "Card Receipts Export
 * Pop-up". Which choices are open follows the login's two switches
 * (`cardReceiptsExport.ts`); the file's name shows under the fields.
 *
 * With a statement picked in Period (2026-12-11) the period exported is that statement; Card is locked to its bank when the pick
 * names one (an older saved pick), else it is the pop-up's own (2026-12-18).
 */
export default function ExportDialog({ month, range, statement = null, canExport, canExportAll, startBank, onExport, onClose }: {
  /** The period on screen: the month, or the custom From–To (which replaces it). The export follows it. */
  month: string;
  range?: { from: string; to: string } | null;
  /** A bank's statement picked in Period: it replaces the month / range. */
  statement?: StatementScope | null;
  canExport: boolean;
  canExportAll: boolean;
  /** The Card filter's bank on the page ('' = both). */
  startBank: string;
  onExport: (choice: ExportChoice) => Promise<void>;
  onClose: () => void;
}) {
  const perms = { canExport, canExportAll };
  const [choice, setChoice] = useState<ExportChoice>(() => startingChoice(perms, statement?.issuer || startBank));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const periodText = statement ? statementOptionLabel(statement) : range ? rangeLabel(range.from, range.to) : month ? monthLabel(month) : 'this month';
  const bank = exportBank(choice, statement);

  return (
    <FormModal
      title="Export"
      size="s"
      onClose={onClose}
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        setError('');
        try {
          await onExport({ ...choice, bank });
          onClose();
        } catch (err) {
          setError((err as Error).message || 'Could not build the file.');
          setSaving(false);
        }
      }}
      submitLabel="Download"
      savingLabel="Preparing…"
      saving={saving}
      footerNote={exportFileName({ ...choice, bank }, exportPeriodKey(month, range, statement))}
    >
      {error ? <div className="ccr-form-error" role="alert">{error}</div> : null}
      <FormSection>
        <FormField name="bank" id="ccr-ex-bank" label="Card">
          <FormPicker id="ccr-ex-bank" value={bank} onChange={(bank) => setChoice((c) => ({ ...c, bank }))}
            options={[{ value: '', label: 'Amex and Encore' }, ...BANK_FILTERS.map((b) => ({ value: b.key, label: b.label }))]}
            sheetTitle="Card" keepInForm disabled={saving || Boolean(statement?.issuer && choice.months === 'month')} />
        </FormField>
        {showMonths(perms) ? (
          <FormField name="months" id="ccr-ex-months" label="Period">
            <FormPicker<ExportMonths> id="ccr-ex-months" value={choice.months} onChange={(months) => setChoice((c) => ({ ...c, months }))}
              options={[
                { value: 'month', label: periodText, disabled: !thisMonthAllowed(perms) },
                { value: 'all', label: 'All months', disabled: !allMonthsAllowed(choice, perms) }
              ]}
              sheetTitle="Period" keepInForm disabled={saving} />
          </FormField>
        ) : null}
        <FormField name="format" id="ccr-ex-format" label="Format">
          <FormPicker<ExportFormat> id="ccr-ex-format" value={choice.format} onChange={(format) => setChoice((c) => ({ ...c, format }))}
            options={[
              { value: 'xlsx', label: 'Excel (.xlsx)' },
              { value: 'pdf', label: 'PDF', disabled: !pdfAllowed(choice, perms) }
            ]}
            sheetTitle="Format" keepInForm disabled={saving} />
        </FormField>
      </FormSection>
    </FormModal>
  );
}

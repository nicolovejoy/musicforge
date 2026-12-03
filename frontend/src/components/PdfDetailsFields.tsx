// The fields an uploaded PDF is described by: title, composer, what it is
// written for, and the key on the page. Shared by the upload dialog and the
// edit-details dialog; the draft and its rules live in pdfDetailsLogic.ts.
// A field filled from what was read on the device (chart import Phase 2) is
// tinted and described by where its value came from.
import { useId } from 'react';
import copy from '@/content/pdfDetails.json';
import { formatKey } from '@/types/catalog';
import { importSourceLine, type DraftField, type GuessMark } from '@/utils/importReviewLogic';
import { PAGE_KEY_CHOICES, WRITTEN_FOR_VALUES, type PdfDetailsDraft } from '@/utils/pdfDetailsLogic';

const INPUT_CLASS = 'w-full px-3 py-2 bg-surface border-2 border-line text-ink-strong rounded-none';
const INPUT_MARKED_CLASS = 'w-full px-3 py-2 bg-accent-tint border-2 border-accent text-ink-strong rounded-none';
const FIELDSET_CLASS = 'space-y-1';
const FIELDSET_MARKED_CLASS = 'space-y-1 p-2 bg-accent-tint border-2 border-accent';

export function PdfDetailsFields({ value, onChange, disabled, marks }: {
  value: PdfDetailsDraft;
  onChange: (next: PdfDetailsDraft) => void;
  disabled?: boolean;
  /** Where each guessed field's value was read from; a field without a mark draws as Phase 1's. */
  marks?: Partial<Record<DraftField, GuessMark>>;
}) {
  const titleId = useId(); const composerId = useId(); const keyId = useId(); const radioName = useId();
  const sourceBase = useId();

  /** The class and description of one field: the mark's, or none. */
  const look = (field: DraftField, plain: string, tinted: string) => {
    const mark = marks?.[field];
    if (!mark) return { className: plain, describedBy: undefined, source: null };
    const id = `${sourceBase}-${field}`;
    return {
      className: tinted,
      describedBy: id,
      source: <p id={id} className="text-xs text-accent-ink">{importSourceLine(mark)}</p>,
    };
  };
  const title = look('title', INPUT_CLASS, INPUT_MARKED_CLASS);
  const composer = look('composer', INPUT_CLASS, INPUT_MARKED_CLASS);
  const writtenFor = look('writtenFor', FIELDSET_CLASS, FIELDSET_MARKED_CLASS);
  const pageKey = look('pageKey', INPUT_CLASS, INPUT_MARKED_CLASS);

  return (
    <>
      <label htmlFor={titleId} className="block text-sm text-ink-muted">Title</label>
      <input id={titleId} value={value.title} disabled={disabled} aria-describedby={title.describedBy}
        onChange={(e) => onChange({ ...value, title: e.target.value })} className={title.className} />
      {title.source}
      <label htmlFor={composerId} className="block text-sm text-ink-muted">{copy.fields.composer}</label>
      <input id={composerId} value={value.composer} disabled={disabled} aria-describedby={composer.describedBy}
        onChange={(e) => onChange({ ...value, composer: e.target.value })} className={composer.className} />
      {composer.source}
      <fieldset disabled={disabled} aria-describedby={writtenFor.describedBy} className={writtenFor.className}>
        <legend className="text-sm text-ink-muted">{copy.fields.writtenFor}</legend>
        {WRITTEN_FOR_VALUES.map((w) => (
          <label key={w} className="flex items-center gap-2 text-ink-strong">
            <input type="radio" name={radioName} value={w} checked={value.writtenFor === w}
              onChange={() => onChange({ ...value, writtenFor: w })} />
            {copy.writtenFor[w]}
          </label>
        ))}
      </fieldset>
      {writtenFor.source}
      <label htmlFor={keyId} className="block text-sm text-ink-muted">{copy.fields.key}</label>
      <select id={keyId} value={value.pageKey} disabled={disabled} aria-describedby={pageKey.describedBy}
        onChange={(e) => onChange({ ...value, pageKey: e.target.value })} className={pageKey.className}>
        <option value="">{copy.fields.keyNotSet}</option>
        {PAGE_KEY_CHOICES.map((k) => {
          const minor = k.length > 1 && k.endsWith('m');
          const root = minor ? k.slice(0, -1) : k;
          return <option key={k} value={k}>{formatKey(root)} {minor ? copy.fields.minor : copy.fields.major}</option>;
        })}
      </select>
      {pageKey.source}
    </>
  );
}

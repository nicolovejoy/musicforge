// The form file the catalog build writes for a Core (tools/core_form_builder.py):
// its bars, chords, words, repeats and play order. Read-only here; the chords
// view reads it and never writes it back.

export interface FormHarmony {
  at: string;
  root: string | null;
  kind: string | null;
  text: string | null;
  bass?: string;
  optional?: boolean;
  degrees?: unknown[];
  pitches?: string[];
  intervalSet?: string;
}

export interface FormSyllable {
  at: string;
  text: string;
  syllabic: 'single' | 'begin' | 'middle' | 'end';
}

export interface FormMeasure {
  n: number;
  len?: string;
  harmony: FormHarmony[];
  lyrics: Record<string, FormSyllable[]>;
}

export interface CoreForm {
  schema: 1;
  builder: string;
  coreSha256: string;
  includeVersion: string;
  title: string;
  key: string;
  time: string | null;
  tempoBpm: number | null;
  pickup: string | null;
  midiLeadIn: string;
  scores: number;
  measures: FormMeasure[];
  verses: { number: number; passes: number[] }[];
  sections: { measure: number; names: string[] }[];
  form: unknown[];
  texts: { measure: number; atEnd: boolean; text: string }[];
  afterText: string[];
  resolved: boolean;
  unresolved: string[];
  order: number[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMeasure(value: unknown): boolean {
  return (
    isObject(value) &&
    typeof value.n === 'number' &&
    Array.isArray(value.harmony) &&
    isObject(value.lyrics)
  );
}

/** The value as a CoreForm when it has the shape the viewer reads, else null.
 *  It checks the fields the viewer relies on and does not copy or reshape. */
export function parseCoreForm(value: unknown): CoreForm | null {
  if (!isObject(value) || value.schema !== 1) return null;
  if (typeof value.title !== 'string' || typeof value.key !== 'string') return null;
  if (
    !Array.isArray(value.measures) ||
    !Array.isArray(value.order) ||
    !Array.isArray(value.sections) ||
    !Array.isArray(value.texts) ||
    !Array.isArray(value.unresolved)
  ) {
    return null;
  }
  if (!value.order.every((n) => typeof n === 'number')) return null;
  if (!value.measures.every(isMeasure)) return null;
  return value as unknown as CoreForm;
}

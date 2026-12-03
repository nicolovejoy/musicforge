export type CatalogStatus = 'draft' | 'previewing' | 'saved';

export interface FeedbackEntry {
  role: 'user' | 'assistant';
  content: string;
}

export interface SongwriterDraft {
  id: string;
  ownerId: string;
  title: string;
  content: string;
  source: 'firestore' | 'drive';
  key?: string;
  tempo?: number;
  timeSignature?: string;
  catalogStatus?: CatalogStatus;
  feedbackHistory?: FeedbackEntry[];
  catalogTitle?: string;
  catalogChartId?: string;
  displayKey?: string;
  savedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface SongwriterDraftData {
  ownerId: string;
  title: string;
  content: string;
  key?: string;
  tempo?: number;
  timeSignature?: string;
  catalogStatus?: CatalogStatus;
  feedbackHistory?: FeedbackEntry[];
  catalogTitle?: string;
  displayKey?: string;
  savedAt?: { toDate?: () => Date };
  createdAt: { toDate?: () => Date };
  updatedAt: { toDate?: () => Date };
}

export interface ParsedChart {
  title: string;
  author: string;
  key: string;
  tempo: number | null;
  timeSignature: string;
  sections: ChartSection[];
}

export interface ChartSection {
  name: string;
  lines: ChartLine[];
  inheritedChords?: ChartLine[];  // bars copied from previous same-label section
}

export type Annotation = 'stop' | 'hold' | 'push';

export interface Slot {
  chord: string;           // chord name, '/', '%', '-', or '.'
  annotation?: Annotation;
}

export interface Measure {
  slots: Slot[];
}

export interface ChartLine {
  type: 'bars' | 'lyrics' | 'break';
  content: string; // raw text for lyrics
  measures?: Measure[]; // structured bar data with measure boundaries
  chords?: string[]; // flat chord list (deprecated, kept for backward compat)
}

export interface DraftVersion {
  id: string;
  content: string;
  title: string;
  key?: string;
  tempo?: number;
  timeSignature?: string;
  createdAt: Date;
}

export interface ChordWarning {
  chord: string;
  message: string;
  suggestions: string[];
}

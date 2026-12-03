import {
  addDoc,
  collection,
  doc,
  deleteDoc,
  deleteField,
  onSnapshot,
  setDoc,
  updateDoc,
  serverTimestamp,
  query,
  orderBy,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { SongwriterDraft, SongwriterDraftData, DraftVersion } from '@/types/songwriter';
import { parseHeaderFields } from '@/lib/chartParser';

const COLLECTION = 'songwriterDrafts';

function toDraft(id: string, data: SongwriterDraftData): SongwriterDraft {
  return {
    id,
    ownerId: data.ownerId,
    title: data.title || 'Untitled',
    content: data.content || '',
    source: 'firestore',
    key: data.key,
    tempo: data.tempo,
    timeSignature: data.timeSignature,
    catalogStatus: data.catalogStatus,
    feedbackHistory: data.feedbackHistory,
    catalogTitle: data.catalogTitle,
    displayKey: data.displayKey,
    savedAt: data.savedAt?.toDate?.() || undefined,
    createdAt: data.createdAt?.toDate?.() || new Date(),
    updatedAt: data.updatedAt?.toDate?.() || new Date(),
  };
}

export function subscribeToDrafts(
  ownerId: string,
  callback: (drafts: SongwriterDraft[]) => void
): Unsubscribe {
  const q = query(
    collection(db, COLLECTION),
    where('ownerId', '==', ownerId),
    orderBy('updatedAt', 'desc')
  );

  return onSnapshot(q, (snapshot) => {
    const drafts = snapshot.docs.map((d) => toDraft(d.id, d.data() as SongwriterDraftData));
    callback(drafts);
  });
}

export async function createDraft(ownerId: string, content: string): Promise<string> {
  const ref = doc(collection(db, COLLECTION));
  const headers = parseHeaderFields(content);

  await setDoc(ref, {
    ownerId,
    content,
    title: headers.title || 'Untitled',
    key: headers.key || undefined,
    tempo: headers.tempo ?? undefined,
    timeSignature: headers.timeSignature,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return ref.id;
}

export async function updateDraftContent(id: string, content: string): Promise<void> {
  const headers = parseHeaderFields(content);
  const data: Record<string, unknown> = {
    content,
    title: headers.title || 'Untitled',
    timeSignature: headers.timeSignature,
    updatedAt: serverTimestamp(),
  };

  // Only set key/tempo if present (avoid overwriting with undefined)
  if (headers.key) data.key = headers.key;
  if (headers.tempo !== null) data.tempo = headers.tempo;

  await updateDoc(doc(db, COLLECTION, id), data);
}

export async function updateDraftCatalogStatus(
  id: string,
  status: 'draft' | 'previewing' | 'saved',
  extra?: Record<string, unknown>
): Promise<void> {
  const data: Record<string, unknown> = {
    catalogStatus: status,
    updatedAt: serverTimestamp(),
  };
  // #947: updateDoc throws on an undefined value, so an extra field passed as
  // undefined means "remove it" and goes out as deleteField().
  for (const [field, value] of Object.entries(extra ?? {})) {
    data[field] = value === undefined ? deleteField() : value;
  }
  await updateDoc(doc(db, COLLECTION, id), data);
}

export async function updateDraftFeedbackHistory(
  id: string,
  history: Array<{ role: string; content: string }>
): Promise<void> {
  await updateDoc(doc(db, COLLECTION, id), {
    feedbackHistory: history,
    updatedAt: serverTimestamp(),
  });
}

export async function updateDraftDisplayKey(id: string, displayKey: string): Promise<void> {
  await updateDoc(doc(db, COLLECTION, id), { displayKey });
}

export async function deleteDraft(id: string): Promise<void> {
  await deleteDoc(doc(db, COLLECTION, id));
}

// --- Draft version history ---

export async function createDraftVersion(draftId: string, content: string): Promise<void> {
  const headers = parseHeaderFields(content);
  await addDoc(collection(db, COLLECTION, draftId, 'versions'), {
    content,
    title: headers.title || 'Untitled',
    key: headers.key || undefined,
    tempo: headers.tempo ?? undefined,
    timeSignature: headers.timeSignature,
    createdAt: serverTimestamp(),
  });
}

export function subscribeToDraftVersions(
  draftId: string,
  callback: (versions: DraftVersion[]) => void
): Unsubscribe {
  const q = query(
    collection(db, COLLECTION, draftId, 'versions'),
    orderBy('createdAt', 'desc')
  );

  return onSnapshot(q, (snapshot) => {
    const versions = snapshot.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        content: data.content || '',
        title: data.title || 'Untitled',
        key: data.key,
        tempo: data.tempo,
        timeSignature: data.timeSignature,
        createdAt: data.createdAt?.toDate?.() || new Date(),
      } as DraftVersion;
    });
    callback(versions);
  });
}

export async function restoreDraftVersion(draftId: string, version: DraftVersion): Promise<void> {
  await updateDraftContent(draftId, version.content);
}

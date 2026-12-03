// The form file of a Core: the device's copy first, one GET second, written
// through (#1087). The fetch itself is deviceLibraryFetch's; mocked here.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { readCoreForm } from './coreFormSource';

const fetchForm = vi.fn();
vi.mock('@/services/deviceLibraryFetch', () => ({
  fetchForm: (...args: unknown[]) => fetchForm(...args),
}));

const formOf = (sha: string): CoreForm => ({ ...parseCoreForm(canthelp)!, coreSha256: sha });
const SHA = 'a'.repeat(64);

beforeEach(() => {
  fetchForm.mockReset();
});

describe('readCoreForm', () => {
  it('returns the held form without a fetch', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putForms([formOf(SHA)]);
    expect(await readCoreForm(SHA, mirror)).toEqual(formOf(SHA));
    expect(fetchForm).not.toHaveBeenCalled();
  });

  it('fetches on a miss, stores the form and returns it', async () => {
    const mirror = new InMemoryScoreMirror();
    fetchForm.mockResolvedValue(formOf(SHA));
    const signal = new AbortController().signal;
    expect(await readCoreForm(SHA, mirror, signal)).toEqual(formOf(SHA));
    expect(fetchForm).toHaveBeenCalledWith(SHA, signal);
    expect(await mirror.getForm(SHA)).toEqual(formOf(SHA));
  });

  it('returns null for a fetched form of another hash, and does not store it', async () => {
    const mirror = new InMemoryScoreMirror();
    fetchForm.mockResolvedValue(formOf('b'.repeat(64)));
    expect(await readCoreForm(SHA, mirror)).toBeNull();
    expect(await mirror.getForm(SHA)).toBeUndefined();
    expect(await mirror.getForm('b'.repeat(64))).toBeUndefined();
  });

  it('fetches and returns with no mirror', async () => {
    fetchForm.mockResolvedValue(formOf(SHA));
    expect(await readCoreForm(SHA, null)).toEqual(formOf(SHA));
  });

  it('still returns the form when the write fails', async () => {
    const mirror = new InMemoryScoreMirror();
    mirror.putForms = () => Promise.reject(new Error('quota'));
    fetchForm.mockResolvedValue(formOf(SHA));
    expect(await readCoreForm(SHA, mirror)).toEqual(formOf(SHA));
  });

  it('fetches when reading the device fails', async () => {
    const mirror = new InMemoryScoreMirror();
    mirror.getForm = () => Promise.reject(new Error('idb'));
    fetchForm.mockResolvedValue(formOf(SHA));
    expect(await readCoreForm(SHA, mirror)).toEqual(formOf(SHA));
  });

  it('rejects when the fetch rejects', async () => {
    const mirror = new InMemoryScoreMirror();
    fetchForm.mockRejectedValue(new Error('offline'));
    await expect(readCoreForm(SHA, mirror)).rejects.toThrow('offline');
  });

  it('returns null when there is no form to fetch', async () => {
    const mirror = new InMemoryScoreMirror();
    fetchForm.mockResolvedValue(null);
    expect(await readCoreForm(SHA, mirror)).toBeNull();
  });
});

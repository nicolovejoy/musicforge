// #727: a new draft does not persist until the user edits it or gives it a
// name. The editor opens on an in-memory template; the first real write
// creates the file, later writes update it, and Back on an untouched draft
// leaves nothing behind.
import { describe, it, expect, vi } from 'vitest';
import { DriveError } from '@/storage/driveTypes';
import { DRAFT_SAVE_COPY, draftSaveFailureKind, draftSaveFailureNotice, backStaysInEditor, createLazyDraftWriter, draftTouched, saveStatusDisplay, statusAfterEdit, statusAfterWrite, isUnsavedDraft, unsavedDraft, UNSAVED_DRAFT_ID } from './lazyDraftLogic';

const TEMPLATE = 'Title:\nAuthor: Nico\nKey: C\n\n[1]\n| C |\n';

function ops(over: Partial<{ create: (c: string) => Promise<string>; update: (id: string, c: string) => Promise<void> }> = {}) {
  return {
    create: vi.fn(async () => 'id-1'),
    update: vi.fn(async () => {}),
    ...over,
  };
}

describe('unsavedDraft', () => {
  it('is an in-memory draft with the template as content and no id', () => {
    const now = new Date('2026-10-13T00:00:00Z');
    const d = unsavedDraft(TEMPLATE, 'u1', now);
    expect(d.id).toBe(UNSAVED_DRAFT_ID);
    expect(isUnsavedDraft(d)).toBe(true);
    expect(d.content).toBe(TEMPLATE);
    expect(d.ownerId).toBe('u1');
    expect(d.title).toBe('');
    expect(d.catalogStatus).toBe('draft');
    expect(d.createdAt).toBe(now);
    expect(d.updatedAt).toBe(now);
  });

  it('a stored draft is not unsaved', () => {
    expect(isUnsavedDraft({ id: 'fs-1' })).toBe(false);
  });
});

describe('draftTouched', () => {
  it('is false while the content is still the template', () => {
    expect(draftTouched(TEMPLATE, TEMPLATE)).toBe(false);
  });

  it('a title entry is a touch', () => {
    expect(draftTouched(TEMPLATE.replace('Title:', 'Title: My Song'), TEMPLATE)).toBe(true);
  });

  it('any other content change is a touch', () => {
    expect(draftTouched(`${TEMPLATE}| G |\n`, TEMPLATE)).toBe(true);
  });
});

describe('createLazyDraftWriter', () => {
  it('starts unsaved and creates on the first write, then updates', async () => {
    const o = ops();
    const w = createLazyDraftWriter(o, null);
    expect(w.persisted).toBe(false);
    expect(w.id).toBeNull();
    await expect(w.write('Title: A')).resolves.toBe('id-1');
    expect(o.create).toHaveBeenCalledWith('Title: A');
    expect(o.update).not.toHaveBeenCalled();
    expect(w.persisted).toBe(true);
    expect(w.id).toBe('id-1');
    await w.write('Title: AB');
    expect(o.create).toHaveBeenCalledTimes(1);
    expect(o.update).toHaveBeenCalledWith('id-1', 'Title: AB');
  });

  it('an existing draft only ever updates', async () => {
    const o = ops();
    const w = createLazyDraftWriter(o, 'fs-7');
    expect(w.persisted).toBe(true);
    await expect(w.write('x')).resolves.toBe('fs-7');
    expect(o.create).not.toHaveBeenCalled();
    expect(o.update).toHaveBeenCalledWith('fs-7', 'x');
  });

  it('a write that lands while the create is in flight shares it and follows with an update', async () => {
    let finish!: (id: string) => void;
    const o = ops({ create: vi.fn(() => new Promise<string>((resolve) => { finish = resolve; })) });
    const w = createLazyDraftWriter(o, null);
    const first = w.write('Title: A');
    const second = w.write('Title: AB');
    expect(o.create).toHaveBeenCalledTimes(1);
    finish('id-1');
    await expect(first).resolves.toBe('id-1');
    await expect(second).resolves.toBe('id-1');
    expect(o.create).toHaveBeenCalledTimes(1);
    // The newer content was not in the create, so it is written after it.
    expect(o.update).toHaveBeenCalledWith('id-1', 'Title: AB');
  });

  it('a write queued behind the create with the same content skips the follow-up update', async () => {
    let finish!: (id: string) => void;
    const o = ops({ create: vi.fn(() => new Promise<string>((resolve) => { finish = resolve; })) });
    const w = createLazyDraftWriter(o, null);
    const first = w.write('Title: A');
    const second = w.write('Title: A'); // Back right after the autosave create fired
    finish('id-1');
    await expect(first).resolves.toBe('id-1');
    await expect(second).resolves.toBe('id-1');
    expect(o.update).not.toHaveBeenCalled();
  });

  it('a failed create leaves the draft unsaved, so the next write tries again', async () => {
    const o = ops({ create: vi.fn<(c: string) => Promise<string>>().mockRejectedValueOnce(new Error('blocked')).mockResolvedValueOnce('id-2') });
    const w = createLazyDraftWriter(o, null);
    await expect(w.write('Title: A')).rejects.toThrow('blocked');
    expect(w.persisted).toBe(false);
    await expect(w.write('Title: A')).resolves.toBe('id-2');
    expect(o.create).toHaveBeenCalledTimes(2);
    expect(o.update).not.toHaveBeenCalled();
  });

  it('a write queued behind a create that fails also rejects and leaves nothing created', async () => {
    let fail!: (e: Error) => void;
    const o = ops({ create: vi.fn(() => new Promise<string>((_resolve, reject) => { fail = reject; })) });
    const w = createLazyDraftWriter(o, null);
    const first = w.write('Title: A');
    const second = w.write('Title: AB');
    fail(new Error('blocked'));
    await expect(first).rejects.toThrow('blocked');
    await expect(second).rejects.toThrow('blocked');
    expect(w.persisted).toBe(false);
    expect(o.update).not.toHaveBeenCalled();
  });
});

// #741: "Draft saved" only after a write has landed.
describe('save status', () => {
  it('an untouched template shows no status at all', () => {
    expect(saveStatusDisplay('none')).toBeNull();
  });
  it('an edit not yet written reads unsaved, never Saved', () => {
    expect(statusAfterEdit(false, true)).toBe('unsaved');
    expect(saveStatusDisplay('unsaved')?.text).toBe('Unsaved changes');
  });
  it('a template edited back to untouched shows nothing', () => {
    expect(statusAfterEdit(false, false)).toBe('none');
  });
  it('a write in flight reads Saving', () => {
    expect(saveStatusDisplay('saving')?.text).toBe('Saving…');
  });
  it('a landed write reads Draft saved', () => {
    expect(saveStatusDisplay('saved')?.text).toBe('Draft saved');
  });
  it('a second edit after a landed write is unsaved again', () => {
    expect(statusAfterEdit(true, false)).toBe('unsaved');
  });
});

describe('statusAfterWrite', () => {
  it('stays unsaved when the user typed during the in-flight write', () => {
    expect(statusAfterWrite('abc', 'abcd')).toBe('unsaved');
  });
  it('reads saved when the content is unchanged since the write began', () => {
    expect(statusAfterWrite('abc', 'abc')).toBe('saved');
  });
});

describe('backStaysInEditor', () => {
  it('stays when the save on Back failed and there is unwritten text, for a draft saved before', () => {
    expect(backStaysInEditor({ flushFailed: true, persisted: true, touched: true })).toBe(true);
  });
  it('stays for a draft never saved whose first write failed', () => {
    expect(backStaysInEditor({ flushFailed: true, persisted: false, touched: true })).toBe(true);
  });
  it('stays for a draft never saved that still has unwritten text', () => {
    expect(backStaysInEditor({ flushFailed: false, persisted: false, touched: true })).toBe(true);
  });
  it('leaves when the save worked', () => {
    expect(backStaysInEditor({ flushFailed: false, persisted: true, touched: false })).toBe(false);
  });
  it('leaves when the save worked and a newer edit arrived during it, as before', () => {
    expect(backStaysInEditor({ flushFailed: false, persisted: true, touched: true })).toBe(false);
  });
  it('leaves when nothing is unwritten, whatever the save did', () => {
    expect(backStaysInEditor({ flushFailed: true, persisted: true, touched: false })).toBe(false);
    expect(backStaysInEditor({ flushFailed: false, persisted: false, touched: false })).toBe(false);
  });
});

describe('draftSaveFailureKind', () => {
  const firestore = { driveDraft: false, driveConnected: true };
  const drive = { driveDraft: true, driveConnected: true };

  it('a network failure, or anything unrecognised, can be tried again', () => {
    expect(draftSaveFailureKind(new DriveError('network', 'Failed to fetch'), drive)).toBe('retry');
    expect(draftSaveFailureKind(new DriveError('quota', 'rate limit', 403), drive)).toBe('retry');
    expect(draftSaveFailureKind(new Error('network down'), firestore)).toBe('retry');
    expect(draftSaveFailureKind({ code: 'unavailable' }, firestore)).toBe('retry');
    expect(draftSaveFailureKind('nope', firestore)).toBe('retry');
  });

  it('an ended Drive session needs a reconnect', () => {
    expect(draftSaveFailureKind(new DriveError('unauthorized', 'disconnected'), drive)).toBe('reconnect');
  });

  it('a Drive draft with the connection gone needs a reconnect, whatever was thrown', () => {
    expect(draftSaveFailureKind(new Error('Storage is not connected'), { driveDraft: true, driveConnected: false })).toBe('reconnect');
  });

  it('a Firestore draft never asks for a Drive reconnect because Drive is off', () => {
    expect(draftSaveFailureKind(new Error('network down'), { driveDraft: false, driveConnected: false })).toBe('retry');
  });

  it('a file or record that is gone is missing', () => {
    expect(draftSaveFailureKind(new DriveError('not_found', 'File not found', 404), drive)).toBe('missing');
    expect(draftSaveFailureKind({ code: 'not-found' }, firestore)).toBe('missing');
    // Gone wins over a dropped connection: reconnecting would not bring it back.
    expect(draftSaveFailureKind(new DriveError('not_found', 'File not found', 404), { driveDraft: true, driveConnected: false })).toBe('missing');
  });
});

describe('draftSaveFailureNotice', () => {
  it('retry keeps the words it always had and offers nothing more', () => {
    expect(draftSaveFailureNotice('retry')).toEqual({ text: DRAFT_SAVE_COPY.firstWriteFailed, reconnect: false, copy: false });
    expect(DRAFT_SAVE_COPY.firstWriteFailed).toBe('Could not save the draft. Check your connection and try again.');
  });
  it('reconnect offers Reconnect, and Copy text because reconnecting leaves the page', () => {
    expect(draftSaveFailureNotice('reconnect')).toEqual({ text: DRAFT_SAVE_COPY.backSaveReconnect, reconnect: true, copy: true });
  });
  it('missing offers Copy text only', () => {
    expect(draftSaveFailureNotice('missing')).toEqual({ text: DRAFT_SAVE_COPY.backSaveMissing, reconnect: false, copy: true });
  });
});

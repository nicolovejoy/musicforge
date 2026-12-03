/** B10: exercise groupService through the real bandApi HTTP adapter. */
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../firebase', () => ({ db: {} }));
vi.mock('./api', () => ({ getAuthHeaders: async () => ({ Authorization: 'Bearer t', 'Content-Type': 'application/json' }) }));
vi.mock('./apiBase', () => ({ API_BASE: '/api' }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), doc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(),
  setDoc: vi.fn(), updateDoc: vi.fn(), deleteDoc: vi.fn(), deleteField: vi.fn(),
  onSnapshot: vi.fn(), serverTimestamp: vi.fn(), query: vi.fn(), where: vi.fn(),
  arrayUnion: vi.fn(), arrayRemove: vi.fn(),
}));
import { getDoc, getDocs, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { createGroup, leaveGroup } from './groupService';
const band = {
  id: 'server-id', name: 'Trimmed', code: 'smoky-monk-vamp', ownerId: 'authenticated-uid',
  createdAt: '2026-09-20T10:00:00Z', updatedAt: '2026-09-20T11:00:00Z',
};
function reply(status: number, body: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }));
}
afterEach(() => {
  for (const method of [getDoc, getDocs, setDoc, updateDoc, deleteDoc]) expect(method).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
describe('server membership through groupService', () => {
  it('create returns the backend identity, code and timestamps', async () => {
    const fetchMock = reply(200, { band });
    expect(await createGroup('  Trimmed  ')).toEqual({
      ...band, createdAt: new Date(band.createdAt), updatedAt: new Date(band.updatedAt),
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/v2/bands', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ name: '  Trimmed  ' }),
    }));
  });
  it('leave lets the server derive the caller from authentication', async () => {
    const fetchMock = reply(200, { removed: 'authenticated-uid' });
    await expect(leaveGroup('b1')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith('/api/v2/bands/b1/leave', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock.mock.calls[0][1]?.body).toBeUndefined();
  });
  it.each([
    [400, 'Transfer ownership to another member before leaving.'],
    [400, 'Delete the band instead — you are its only member.'],
    [404, 'Not a member of this band'],
    [409, 'This band is being deleted'],
    [503, 'Firestore not available'],
  ])('surfaces leave failure %s: %s', async (status, message) => {
    reply(status, { error: message });
    await expect(leaveGroup('b1')).rejects.toMatchObject({ status, message });
  });
  it('create surfaces failure without falling back to client writes', async () => {
    reply(503, { error: 'Failed to generate unique band code' });
    await expect(createGroup('New')).rejects.toMatchObject({ status: 503 });
  });
});

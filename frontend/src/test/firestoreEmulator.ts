import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  connectFirestoreEmulator,
  getFirestore,
  type EmulatorMockTokenOptions,
  type Firestore,
} from 'firebase/firestore';

// Deliberately fixed to a demo project and loopback: never a production client.
const projectId = 'demo-musicforge';
const host = '127.0.0.1';
const port = 8181;

/** SDK clients with emulator-issued identities; no Firebase Auth service needed. */
export function createEmulatorClients() {
  const apps: FirebaseApp[] = [];
  const clients = new Map<string, Firestore>();

  function client(identity: string, mockUserToken?: string | EmulatorMockTokenOptions) {
    let db = clients.get(identity);
    if (!db) {
      const app = initializeApp({ projectId }, `rules-${identity}-${crypto.randomUUID()}`);
      apps.push(app);
      db = getFirestore(app);
      connectFirestoreEmulator(db, host, port, { mockUserToken });
      clients.set(identity, db);
    }
    return db;
  }

  return {
    // `asUser` signs in with the SDK's default provider, 'custom'.
    asUser: (uid: string) => client(`user:${uid}`, { sub: uid }),
    // #1099: a user whose token names its sign-in provider and whether its
    // address is confirmed, as a real Firebase Auth ID token does.
    asSignedIn: (uid: string, provider: 'password' | 'google.com', emailVerified: boolean) =>
      client(`user:${uid}:${provider}:${emailVerified}`, {
        sub: uid,
        email: `${uid}@example.com`,
        email_verified: emailVerified,
        firebase: { sign_in_provider: provider, identities: {} },
      }),
    unauthenticated: () => client('unauthenticated'),
    // The emulator's reserved owner token bypasses rules. Fixtures only;
    // never return this client from a service's ../firebase mock.
    fixtures: () => client('fixtures', 'owner'),
    async clear() {
      const response = await fetch(
        `http://${host}:${port}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
        { method: 'DELETE' },
      );
      if (!response.ok) throw new Error(`Emulator cleanup failed: ${response.status}`);
    },
    async cleanup() {
      await Promise.all(apps.map(app => deleteApp(app)));
    },
  };
}

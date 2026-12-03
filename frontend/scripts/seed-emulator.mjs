// Seeds the local Firebase emulators with a dev sign-in account and a small
// catalog. Runs automatically as the first step of `npm run dev:emulator` (after
// the emulators are up, before Vite starts). Idempotent — safe to re-run.
//
// The emulator starts empty on each `dev:emulator` launch, so this guarantees a
// known account to sign in with. Everything else (profile, band, setlists) is
// created through the normal onboarding flow once you sign in — kept minimal on
// purpose so the seed never drifts from the app's Firestore schema.
//
// Catalog: three public BarStock charts in `publishedSongs` and the
// `catalogMeta/current` doc, read from `emulator-catalog-seed.json`. The rows
// show in Browse only when the app is built with `VITE_CATALOG_SOURCE=firestore`
// (the default, `api`, reads the backend route instead).
import fs from 'node:fs';
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';

const EMAIL = 'dev@example.com';
const PASSWORD = 'devpassword123';

const app = initializeApp({
  apiKey: 'demo-emulator',
  authDomain: 'localhost',
  projectId: 'demo-musicforge',
});
const auth = getAuth(app);
connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });

try {
  await createUserWithEmailAndPassword(auth, EMAIL, PASSWORD);
  console.log(`✅ Seeded emulator sign-in account: ${EMAIL} / ${PASSWORD}`);
} catch (err) {
  if (err?.code === 'auth/email-already-in-use') {
    console.log(`ℹ️  Emulator account already present: ${EMAIL}`);
  } else {
    console.error('Emulator seed failed:', err);
    process.exit(1);
  }
}

// The owner token bypasses the rules, which allow no client write to
// `publishedSongs` or `catalogMeta` (as src/test/firestoreEmulator.ts does).
const catalog = JSON.parse(
  fs.readFileSync(new URL('./emulator-catalog-seed.json', import.meta.url), 'utf8'),
);
const db = getFirestore(app);
connectFirestoreEmulator(db, 'localhost', 8080, { mockUserToken: 'owner' });

try {
  const songs = Object.entries(catalog.publishedSongs);
  for (const [id, song] of songs) {
    await setDoc(doc(db, 'publishedSongs', id), { ...song, updatedAt: serverTimestamp() });
  }
  await setDoc(doc(db, 'catalogMeta', 'current'), {
    ...catalog.catalogMeta.current,
    syncedAt: serverTimestamp(),
  });
  console.log(`✅ Seeded emulator catalog: ${songs.length} charts and catalogMeta/current`);
} catch (err) {
  console.error('Emulator catalog seed failed:', err);
  process.exit(1);
}
process.exit(0);

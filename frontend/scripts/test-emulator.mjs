import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const frontend = fileURLToPath(new URL('..', import.meta.url));
const env = { ...process.env };

// Preserve setup-java's JAVA_HOME on CI. Homebrew's keg-only JDK needs an
// explicit path on macOS when the caller has not already selected a JVM.
if (!env.JAVA_HOME && process.platform === 'darwin') {
  env.JAVA_HOME = [
    '/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home',
    '/usr/local/opt/openjdk/libexec/openjdk.jdk/Contents/Home',
  ].find(existsSync);
}

const result = spawnSync(process.execPath, [
  'node_modules/firebase-tools/lib/bin/firebase.js',
  '--config', '../firebase.emulator.json',
  '--project', 'demo-musicforge',
  'emulators:exec', '--only', 'firestore',
  'node scripts/run-emulator-tests.mjs',
], { cwd: frontend, env, stdio: 'inherit' });

if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);

// Eric's chart-options registry (options.json + choices.json from
// lilypond-data/Wrappers). Where `getChartOptionsRegistry()` reads it depends on
// the catalog source setting (services/catalogSourceSetting.ts):
//   - `api`: the route /api/v2/chart-options-registry; if that fails, FALLBACK.
//   - `firestore`: the `registry` of the Firestore doc `catalogMeta/current`. A
//     missing or unreadable doc (or one whose registry is not usable) asks the
//     route, and only a failed route uses FALLBACK. The route stays the second
//     source while it exists; lane 5 of the Fly retirement removes `fromRoute`
//     and the `api` setting with it.
// FALLBACK is a static copy, so the ChartOptionsModal can always render.

import { useEffect, useState } from 'react';
import type { ChartOptionsRegistry } from '@/types/catalog';
import { CATALOG_SOURCE } from './catalogSourceSetting';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || '';
const ENDPOINT = `${BACKEND_URL}/api/v2/chart-options-registry`;

// Fallback fixture. Mirrors the option/choice naming from Eric's
// post-overhaul schema (see memory/project_eric_chart_options_overhaul.md).
// Exported for chartOptionsRegistry.contract.test.ts, which pins this against
// tests/fixtures/chart-param-contracts.json (shared with the backend and the retired iOS
// suites). Not part of the module's runtime API.
export const FALLBACK: ChartOptionsRegistry = {
  options: [
    { name: 'hideLyrics', category: 'language', type: 'toggle', description: 'Hide lyrics', label: 'Hide lyrics' },
    { name: 'noIntro', category: 'structure', type: 'toggle', description: 'Skip the intro', label: 'Skip intro' },
    { name: 'withPianoAndBass', category: 'structure', type: 'toggle', description: 'Include piano and bass', label: 'Piano + bass parts' },
    { name: 'petulaLyrics', category: 'language', type: 'toggle', description: 'Petula Clark lyrics', label: 'Petula Clark lyrics' },
    { name: 'singerGender', category: 'gender', type: 'choice', description: 'Singer voice', label: 'Singer' },
    { name: 'lyricsLanguage', category: 'language', type: 'choice', description: 'Lyrics language', label: 'Lyrics language' },
    { name: 'alternateChords', category: 'chords', type: 'choice', description: 'Chord voicings', label: 'Chords' },
  ],
  choices: [
    { option: 'singerGender', name: 'male', description: 'Male', label: 'Male' },
    { option: 'singerGender', name: 'female', description: 'Female', label: 'Female' },
    { option: 'lyricsLanguage', name: 'english', description: 'English' },
    { option: 'lyricsLanguage', name: 'french', description: 'French' },
    { option: 'lyricsLanguage', name: 'portuguese', description: 'Portuguese' },
    { option: 'lyricsLanguage', name: 'spanish', description: 'Spanish' },
    { option: 'alternateChords', name: 'simple', description: 'Simple Chords' },
    { option: 'alternateChords', name: 'dfb', description: 'Django Fakebook Chords' },
    { option: 'alternateChords', name: 'hlrb', description: 'Hal Leonard Real Book Chords' },
    { option: 'alternateChords', name: 'ireal', description: 'iReal Pro Chords' },
    { option: 'alternateChords', name: 'nolan', description: 'Robin Nolan Chords' },
    { option: 'alternateChords', name: 'oldreal', description: 'Old (illegal) Real Book Chords' },
    { option: 'alternateChords', name: 'newreal', description: 'New (Sher Music) Real Book Chords' },
    { option: 'alternateChords', name: 'newrealalt', description: 'New (Sher Music) Real Book Alternate Chords' },
    { option: 'alternateChords', name: 'firehouse', description: 'Firehouse Jazz Band Fake Book Chords' },
    { option: 'alternateChords', name: 'djam', description: 'Djypsy Djazz Djam Book Chords' },
    { option: 'alternateChords', name: '557', description: '557 Jazz Standards Chords' },
    { option: 'alternateChords', name: 'billevans', description: 'Bill Evans Chords' },
    { option: 'alternateChords', name: 'gilevans', description: 'Gil Evans Chords' },
    { option: 'alternateChords', name: 'nico', description: 'Nico Lovejoy Chords' },
    { option: 'alternateChords', name: 'realdixieland', description: 'Real Dixieland Book Chords' },
    { option: 'alternateChords', name: 'vanilla', description: 'Vanilla Book Chords' },
    { option: 'alternateChords', name: 'colorado', description: 'Colorado Cookbook Chords' },
    { option: 'alternateChords', name: 'nojam', description: 'New Orleans Jam Book Chords' },
    { option: 'alternateChords', name: 'mjq', description: 'Modern Jazz Quartet Chords' },
    { option: 'alternateChords', name: 'cowboy', description: 'Cowboy Chords' },
    { option: 'alternateChords', name: 'jazz', description: 'Jazz Chords' },
    { option: 'alternateChords', name: 'original', description: 'Original Sheet Music Chords' },
  ],
};

let cache: Promise<ChartOptionsRegistry> | null = null;

async function fromRoute(): Promise<ChartOptionsRegistry> {
  try {
    const response = await fetch(ENDPOINT);
    if (!response.ok) throw new Error(`registry fetch ${response.status}`);
    return (await response.json()) as ChartOptionsRegistry;
  } catch {
    return FALLBACK;
  }
}

// Dynamic, so a test that imports this module (for FALLBACK) never loads src/firebase.ts.
async function fromMetaDoc(): Promise<ChartOptionsRegistry | null> {
  try {
    const { readCatalogMetaRegistry } = await import('./catalogMetaRead');
    return await readCatalogMetaRegistry();
  } catch {
    return null;
  }
}

export async function getChartOptionsRegistry(): Promise<ChartOptionsRegistry> {
  if (cache) return cache;
  cache = (async () => (CATALOG_SOURCE === 'firestore' ? await fromMetaDoc() : null) ?? fromRoute())();
  return cache;
}

/** Test-only: reset the in-flight cache so each test starts fresh. */
export function __resetChartOptionsRegistryCache() {
  cache = null;
}

export function getOptionDef(
  registry: ChartOptionsRegistry,
  name: string,
) {
  return registry.options.find((o) => o.name === name);
}

export function getChoicesForOption(
  registry: ChartOptionsRegistry,
  optionName: string,
) {
  return registry.choices.filter((c) => c.option === optionName);
}

/** Short on-screen label for an option (prefers backend `label`, then Eric's
 *  `description`, then the raw name). #140 */
export function optionLabel(
  registry: ChartOptionsRegistry,
  name: string,
): string {
  const o = getOptionDef(registry, name);
  return o?.label ?? o?.description ?? name;
}

export function describeChoice(
  registry: ChartOptionsRegistry,
  optionName: string,
  choiceName: string,
): string {
  const c = registry.choices.find((c) => c.option === optionName && c.name === choiceName);
  return c?.label ?? c?.description ?? choiceName;
}

/** Hook: returns the registry (null while loading). Cached behind
 *  `getChartOptionsRegistry`'s module-level cache, so multiple consumers
 *  share one fetch. */
export function useChartOptionsRegistry(): ChartOptionsRegistry | null {
  const [registry, setRegistry] = useState<ChartOptionsRegistry | null>(null);
  useEffect(() => {
    let cancelled = false;
    getChartOptionsRegistry().then((r) => {
      if (!cancelled) setRegistry(r);
    }).catch(console.error);
    return () => { cancelled = true; };
  }, []);
  return registry;
}

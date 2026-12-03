/**
 * Catalog BarStock songs for the e2e specs and the #728 board. Served through
 * the mocked `/api/v2/catalog` and `/api/v2/songs` routes (`routeCatalog`), so
 * no backend is needed. The lyrics are traditional (public domain).
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

export interface CatalogSong {
  title: string;
  default_key: string;
  format: 'barstock';
  chart_content: string;
  tempo_bpm: number;
  time_signature: string;
  available_params: never[];
  available_options: { toggles: never[]; choices: Record<string, never> };
  has_lyrics: boolean;
  composer: string;
}

export function catalogSong(title: string, chart: string, over: Partial<CatalogSong> = {}): CatalogSong {
  return {
    title,
    default_key: 'c',
    format: 'barstock',
    chart_content: chart,
    tempo_bpm: 120,
    time_signature: '4/4',
    available_params: [],
    available_options: { toggles: [], choices: {} },
    has_lyrics: true,
    composer: 'Traditional',
    ...over,
  };
}

export const WAYFARING_STRANGER_TITLE = 'Wayfaring Stranger';

/** A real-shaped chart: three verses and choruses, a four-bar line under
 *  every lyric, long enough to run to several phone pages. */
export const WAYFARING_STRANGER = catalogSong(
  WAYFARING_STRANGER_TITLE,
  // The chart text lives in a plain file so the #728 board script, plain
  // Node with no TypeScript loader, can read the same bytes.
  readFileSync(new URL('./wayfaring-stranger.chart', import.meta.url), 'utf8'),
  { default_key: 'am', tempo_bpm: 84 },
);

/** Serve `songs` as the whole catalog. Call before `page.goto`. */
export async function routeCatalog(page: Page, songs: CatalogSong[]): Promise<void> {
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', route =>
    route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }),
  );
}

export const ALL_OF_ME_CHANGES_TITLE = 'All of Me Changes';

/** #740's prod repro was All of Me → Chord chart. This is its chord changes
 *  (section C, bar 3 is the two-chord bar `Cmaj7 Em7b5/Bb`, the second chord
 *  long, over a short lyric) under placeholder lyrics, not the song's.
 *  Ten rows: one page on a portrait phone (390×844), two on a landscape one
 *  (844×390), one at a 1192×774 desktop window. */
export const ALL_OF_ME_CHANGES = catalogSong(
  ALL_OF_ME_CHANGES_TITLE,
  `Title: ${ALL_OF_ME_CHANGES_TITLE}
Key: C
Tempo: 240
Time: 4/4

[A]
| C6 | C6 | E7 | E7 |
^Placeholder words ^ride the ^opening ^bars
| A7 | A7 | Dm7 | Dm7 |
^Second line of ^words is ^here to ^stay

[B]
| E7 | E7 | Am7 | Am7 |
^Then the middle ^part comes ^round a^gain
| D7 | D7 | Dm7 | G7 |
^And it turns a^round to ^start the ^tune

[A2]
| C6 | C6 | E7 | E7 |
^Back to the ^top with the ^same old ^bars
| A7 | A7 | Dm7 | Dm7 |
^Words for the ^second ^time a^round

[C]
| F | Fm | Cmaj7 Em7b5/Bb | A7 |
^Take the ^good with the ^bad and ^go ^on
| Dm7 | G7 | C6 | Dm7 G7 |
^And the last line ^ends the ^song for ^good ^now

[Tag]
| Dm7 | G7 | C6 | A7 |
^One more ^time to ^close it ^out
| Dm7 | G7 | C6 | C6 |
^And that is the ^end of the ^tune for ^now
`,
  { default_key: 'c', tempo_bpm: 240, composer: 'E2E Fixture' },
);

export const EVERY_MORNING_TITLE = 'Every Morning';

// Real-length "Every Morning" — 3 verses + interlude + outro, ~35 lines,
// mirrors the fixture in src/lib/printPlayerConsistency.test.tsx. Real
// length matters: a short chart is too short to show a mid-word split under
// a wide chord, or to fill a page. Shared by the print spec and the paged
// sheet geometry spec (#781). Deliberately includes mid-word
// ("at^tention", "dir^ection", "in^tention") and mid-punctuation
// ("alone^, ^there") caret splits matching the #258 smoke-test bug report.
export const EVERY_MORNING_CHART = `Title: Every Morning
Key: C
Tempo: 60
Time: 4/4

[Verse 1]
| C | F |
^When I wake up all alone^, ^there is so much going
| C | F |
^on, so many ^stories flying
| C | F |
^through my head. Trying ^to pretend they're the most important
| G7 | Fmaj7 |
^one for me today. Each one's ^trying to have its say.

[Verse 2]
| C | F |
All these ^competing stories, wanting my at^tention.
| C | F |
^Where do they come from, every ^morning?
| Dmin | G7 |
So ^familiar, so ^eternal,
| Emin | Amin |
always ^present, often ^sticky
| Dmin | G7 |
^unrelentingly trying to ^take
| C | Amin |
center ^stage in my ^day,
| Emin | Dmin | G7 |
in my ^mind for the ^day ... ^

[Verse 3]
| C | F |
When I ^wake up every ^morning,
| C | F |
there's so many thoughts competing for my at^tention.
| G7 | F |
I don't know which dir^ection
| Gmaj7 | Fmaj7 |
to follow my in^tention
| C | F |
Every ^morning when I ^wake up,
| C | F |
^all the stories come ^back
| Dmin | G7 |
sometimes one is ^furiously looking at ^me, saying pay attention to
| C | F |
^me, pay attention to my ^story.
| C | F |
^Can't you see this story wants to ^be
| Emin | Dmin |
center ^stage, for a ^while,
| Dmin | G7 |
for a ^day, or a ^lifetime.

[Interlude]
| C | F |
| C | F |

[Outro]
| C | F |
^So I try ^not to believe
| C | F |
^all the stories ^that my brain
| C | F |
^tries to slip into ^my morning coffee
| G7 | F | C |
^so many of these ^stories cause me ^pain
`;

export const EVERY_MORNING_SONG = catalogSong(EVERY_MORNING_TITLE, EVERY_MORNING_CHART, { tempo_bpm: 60, composer: 'E2E Fixture' });

export const MONDAY_TITLE = 'Monday Comes too Early';

// Real long song, verbatim from tests/fixtures/barstock/monday-comes-too-early.txt
// (also inlined in src/lib/printPlayerConsistency.test.tsx) — the exact
// content Nico's prod smoke reported overflowing a printed page: 13
// sections, ~40 chord/lyric lines, genuinely too long to fit one page. Used
// to reproduce and guard the #258 bug where a layout overflowed its page
// (content bled over the header and off the bottom edge) instead of
// spilling onto page 2; since #772 that guard runs on Modern minimal, the
// one print layout. The paged sheet geometry spec (#781) uses its Interlude
// and continuation pages.
export const MONDAY_CHART = `Title: Monday Comes too Early
Key: Ab
Tempo: 68
Time: 4/4

[Intro]
| Ab | Db |
^Monday comes too ^early every week
| Ab | Fm |
^Monday never makes me ^feel
| Ab | Db |
^Ready to take on this ^modern life of ours
| E9 Eb9 | Ab |
^Just makes me wish ^I could sleep all ^day

[Bridge]
| Ab | Db |
^There was a day when Monday ^seemed so damn exciting
| Ab | Db |
^I had a role where every-^one
| Ab | Fm |
^wanted me there and I ^felt I had a purpose
| E9 Eb9 | Ab |
^... Where did my ^purpose ^go?

[Rap]
| Ab | Db |
Monday never feels so normal
| Ab | Db |
All the ^zombies come out and ^play
| Eb | Db |
When I ^walk my dog, I gotta be more ^careful cause the drivers they ain't
| Ab | Fm |
^looking where they're going they're just ^driving down the road, with their
| Db6 | Eb7 |
^phones tied to their noses and they ^don't think for a second where they're
| Ab | Db |
going    ...
| Ab | Db |

[Verse]
| Ab | Db |
^Monday, Monday hurts
| Ab | Db |
^Monday really sends me ^spinning
| Ab | Fm |
^All those things we ^learned about in school
| Bb7 | Eb7 |
^My kids are asking and I ain't got ^answers I can give them

[Verse]
^Where do we all find our ^purpose?
For some it's fighting the ones that they don't ^like, or the ones they do
^Bombs are dropping, planes ^shot out of the sky
I don't know what any of this does for anyone

[Verse]
It's been ^all kinds of generations ^hating on each other
^Not just the Middle East though they know what they're hating over there
Our crazy president, he's a madman, but what does he do?
He plays on the fiddles of hate

[Verse]
Monday morning makes no sense to me
I wish I could sleep in a little longer
Mondays have been hurting for a while now
Ever since I took off the mask

[Verse]
^... I preach togetherness, I preach ^love for one another
I think Buddha, Christ, and lots of other mystics said that too
And yet ^all I want right now is to stop the ruminations
... I can't even forgive you

[Verse]
Well, Mondays don't necessarily make a lot of sense to me
They don't let my emotions sit nice and pretty
There's one thing I can say about the Monday blues
Tuesday comes along pretty soon, wearing its own pair of shoes

[Verse]
So get through Monday with your head up
Try not to hit anyone out there on the road
Drive wherever you are going
Try to be kind, try to be kind

[Interlude]
| Ab | Db |
| Ab | Db |
^ ^to yourself
| Ab | Fm |
| Bb7 | Eb7 |

[Outro]
| Ab Db | Ab |
Monday, Monday morning
`;

export const MONDAY_SONG = catalogSong(MONDAY_TITLE, MONDAY_CHART, { default_key: 'ab', tempo_bpm: 68, composer: 'E2E Fixture' });

export const PRINT_SONG_TITLE = 'Print Preview Song';

/**
 * The BarStock print specs' short chart (#258, #753): four sections, one
 * mid-word caret split, fits one page. Shared by `barstock-print.spec.ts` and
 * `barstock-raster.spec.ts` (#856), which cannot import each other.
 */
export const PRINT_SONG_CHART = `Title: Print Preview Song
Key: C
Tempo: 120
Time: 4/4

[Verse 1]
| C | F |
When I ^wake up all alone, ^there is so much going
| C | F |
on, so many ^stories flying
| G7 | Fmaj7 |
one for me today. Each one's ^trying to have its say.

[Verse 2]
| C | F |
All these ^competing stories, wanting my ^attention.
| C | F |
^Where do they come from, every ^morning?
| Dmin | G7 |
So ^familiar, so ^eternal,

[Interlude]
| C | F |
| C | F |

[Outro]
| C | F |
^So I try ^not to believe
| G7 | C |
so many of these ^stories cause me ^pain
`;

export const PRINT_SONG = catalogSong(PRINT_SONG_TITLE, PRINT_SONG_CHART, { composer: 'E2E Fixture' });

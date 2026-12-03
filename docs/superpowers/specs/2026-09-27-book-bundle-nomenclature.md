# Book, bundle, score, PDF: nomenclature

**Status:** RULED 2026-09-27 (Nico). All five rulings below are yes, with one
amendment to the definition of a book: it does not say where the source lives.
The "on record before this ruling" section is the audit that led here.

## Why this page exists

On 2026-09-27 Eric offered to host "a bundle of the non-public-domain charts",
and Nico described two concepts: "a book of PDFs" and "a bundle of charts that
need to be compiled". Both sentences use words that already mean something
else in this repo. This page lists what each word means today, where the
record contradicts itself, and one way to settle it.

## What each word meant on record before this ruling

- **Chart** is the general unit. Ruled 2026-09-20, `docs/decisions.md`.
- **Score** and **PDF** are the two payload kinds. A score is notation our
  renderer can redraw in any key. A PDF is fixed pages. Ruled 2026-09-20. A
  BarStock chart is a score under this ruling, because it transposes.
- **Setlist** is an ordered list of charts inside the app, stored in
  Firestore, owned by one person.
- **Book** has three meanings on record:
  1. A published artifact whose source lives outside MusicForge, distinct
     from a setlist, "distributed as a PDF", which "projects into a setlist".
     `docs/edition-overlay-model.md`, section "Setlist vs book".
  2. "A book is a setlist." `docs/decisions.md` 2026-09-17.
  3. In code, a setlist with `sourceBook` set is book-bound, and `HomePage`
     labels it "Book". `frontend/src/types/setlist.ts`.
- **Bundle** is a zip named `<setlist>.musicforge.zip`: one setlist as
  interchange JSON plus one file per user-held chart. Today the chart file is
  BarStock text or an uploaded PDF. `docs/INTERCHANGE_FORMAT.md`,
  `frontend/src/utils/bundle.ts`.
- **Package** is a folder or zip of charts and setlists with a manifest,
  loaded by Subscribe or Import. `docs/user-held-data.md`, ruled 2026-09-09.
  It was never built under that name. The bundle is what got built.
- **Starter set** is a `public` flag on catalog entries. It is not a file and
  not a bundle. Ruled 2026-09-19.
- **Songbook** is a print layout name, "Compact songbook", and marketing copy
  on the How It Works page. It names no data object.

## Where the record contradicted itself

1. **Book.** One doc says a book and a setlist are different objects. A later
   ruling says a book is a setlist. The new phrase "a book of PDFs" would add
   a third sense, a file type.
2. **Bundle and package** are two words for one idea. Only one is built.
3. **Container and payload are being mixed.** "A book of PDFs" and "a bundle
   of charts that need compiling" differ in what is inside, not in what kind
   of file they are. The words for what is inside already exist: PDF and
   score.
4. **"Needs to be compiled" is narrower than "score".** BarStock is a score
   and needs no server compile. Only LilyPond needs the render service.

One fact from the code that bears on this: Eric's own books already mix the
two payload kinds. `tools/book_def.py` records that a book interleaves
LilyPond wrappers with chord PDFs. Country Book is 74 wrappers and 156 chord
PDFs.

## Ruled: four layers, one word each

1. **The unit: chart.** Unchanged.
2. **What we hold of a chart: score or PDF.** Unchanged. When the difference
   matters, say "LilyPond score" or "BarStock score". No new word.
3. **The list: setlist.** A **book** is a setlist that is published: its
   owner issues it as a whole, readers cannot edit it, and a revision reaches
   everyone who holds it. In the app it shows as a read-only, book-bound
   setlist. "Book" names content and authorship. It never names a file type.
   The definition says nothing about where the source lives. Currently the
   source is outside the app, in Eric's repo. That is a fact about today and
   may change.
4. **The file that travels: bundle.** One word for the transport file. A
   bundle carries one setlist and, per chart, a score or a PDF. "Package" is
   retired as a synonym.

Under this, the two concepts from 2026-09-27 are both bundles:

- a **PDF bundle**: every chart travels as fixed pages. The format on main
  carries this today.
- a **score bundle**: charts travel as notation. BarStock scores work today.
  LilyPond scores need a new payload, a render route that accepts source, and
  a build script for Eric's repo.

Eric's offer is then "the Standards Book, as a bundle", and the open choice
is which payload each chart travels as.

One more name is needed. The single PDF that the setlist export produces is
neither a bundle nor a book in the sense above. It is a **book PDF**.

## Rulings (Nico, 2026-09-27)

1. "Book" means a published setlist, read-only to its readers, and never a
   file type. Where its source lives is not part of the definition.
2. "Bundle" is the only word for the transport file. "Package" is retired.
3. The two concepts are a "PDF bundle" and a "score bundle".
4. One bundle may mix PDFs and scores.
5. "Book PDF" is the name for the single-file print export.

## What changed with the ruling

- `docs/decisions.md`: one entry, 2026-09-27.
- `docs/edition-overlay-model.md`: the "Setlist vs book" section reworded.
- `docs/user-held-data.md`: the Packages section notes that the built form is
  the bundle.
- `CLAUDE.md`: a Naming entry under Design Decisions.
- No code renames. `sourceBook`, `isBookBound` and `bundle.ts` already fit.

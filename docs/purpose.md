# Purpose: everyone brings their own charts, and shares them appropriately

Status: DRAFT, 2026-09-09, written at Eric's request that the _why_ be
stated before the _how_ (ownership, audience, identity). Scope is
deliberately narrow: how MusicForge changes so that anyone can bring charts
to the table and share them in appropriate ways. Transposition, Groove
Sync, the metronome, setlists and the viewers are working, understood, and
out of scope here. Everything marked **[assumption]** needs Eric's and
Nico's confirmation. `docs/VISION.md` keeps the one-line identity and the
tenets.

## Where we are

MusicForge today has one source of charts: Eric's LilyPond repo, ingested
by MusicForge, readable by every signed-in account. Users can write a chord
chart in SongForge, and that is the only way anyone else gets a tune in.
Nobody can change the chords on a chart they did not write. Every reader is
a friend with an invited account, so none of this has been a problem.

It becomes a problem the moment we let in people we do not know, and it is
already a limit for the people we do: a band whose book is not Eric's
has no way to use the app.

## Who brings charts, and who receives them

- **The chart author** engraves or writes charts and wants them used,
  credited, and not mangled. Eric today; anyone who imports or writes a
  chart tomorrow. Eric is an author like any other, with a much bigger
  corpus and a different ingest path.
- **The player** wants their own charts in the app next to everyone
  else's, and wants to adapt a chart they were given (different chords, an
  intro, a cut) without asking the author and without breaking the
  author's copy.
- **The leader** wants to hand a band its book: some of it Eric's, some
  imported, some written, all in one setlist.
- **The follower** plays along with a leader. In jam mode this can be
  someone with no account at all, seeing only what the leader is showing.

**[assumption]** The first users are people we know: camp, the two bands,
friends of friends. Strangers follow soon after. The design target is that
anyone can bring a chart and share it with little or no hand-holding.

## The challenges

1. **Players cannot bring their own charts.** People arrive with PDFs,
   iRealPro libraries, MuseScore and MusicXML files, ChordPro, Word
   documents, photos of handwritten pages. Today every one of those is
   either retyped into SongForge or handed to Nico. A band whose book is
   not Eric's is locked out.

2. **Players cannot modify a chart they did not write.** The overlay model
   lets a player change key, octave and lyric language without touching
   the author's chart. It does not let them change chords, add an intro or
   take a cut. The only way to do that is to author a new chart from
   scratch, losing the connection to the original.

3. **There is no notion of who a chart is for.** Every chart has one
   audience: all signed-in users. Nothing records who owns a chart, who
   may read it, or whether the composition is public domain. That is fine
   among friends and untenable with strangers, because most charts are of
   copyrighted compositions and sharing them with the world is not
   something we or Eric can do. Sharing them with your band is normal
   practice and is what we want to model.

4. **A chart's identity is its title.** Two people cannot both have "All of
   Me". An imported chart of a tune Eric already has collides with his.
   Every sharing and modification feature above needs charts to have
   their own identity first.

5. **Setlists are the band's book and already work.** **[assumption]**
   Nothing about setlists needs to change for this; they need to hold
   charts from any source and respect each chart's audience.

## The opportunities

1. **Any band's book, in one place.** A band brings what it has, writes
   what it lacks, borrows what Eric shares, and everyone sees one setlist.
   The app stops being "Eric's book viewer" and becomes the band's stand.

2. **Eric's corpus, shared the way he already shares it.** He plays in
   bands; the bands get his charts. No print runs, no PDF piles, no
   special catalog status. If a band he is not in wants his book, someone
   in it joins one of his. **[assumption]** He wants wider use among people
   he plays with, not a public archive or a marketplace.

3. **A public-domain front door.** About a sixth of Eric's charts are of
   pre-1931 compositions. Marked Public, they give a newcomer, or an
   unauthenticated follower in a jam, something real to play before they
   join a band, and they give the app a front door that depends on nobody's
   rights.

4. **Forks that remember their origin.** "Make my own copy" of a chart,
   change the chords, share it with your band, and still know which of
   Eric's charts it came from. Authors keep their work intact; players get
   the version they actually play.

5. **Every import format is another door into the same model.**
   **[assumption]** PDF upload first because it is what people have; then
   MusicXML, iRealPro, ChordPro. Each one lands as a chart with an owner
   and an audience, no different from a SongForge chart.

## What we are not trying to do

- Not a sheet-music store or a licensing intermediary. We record who owns
  a chart and who may read it; we do not adjudicate rights beyond the
  public-domain line.
- Not a social network. Bands are private groups. There is no feed and no
  discovery of charts beyond what someone shares with you.
- Not a curated catalog with a gatekeeper. Nobody approves what a user
  brings; the only gate is on claiming a chart is Public.
- Not a notation editor. Charts are brought in, adapted and rendered, not
  engraved here.

## How the sharing proposal follows from this

`docs/archive.md` is the answer to challenges 1 to 4:

- Every chart has an owner (challenge 1, opportunity 1 and 5).
- The owner sets the audience, Public, Bands or Private (challenge 3,
  opportunities 2 and 3).
- Editing content is a fork with a link back (challenge 2, opportunity 4).
- A chart's identity is its own id; titles are unique per owner only
  (challenge 4).

If any challenge above is wrong or missing, the proposal should change with
it.

## Open questions

Numbered so answers can be given by number; settled answers land in
`docs/decisions.md`.

1. Is the band the right sharing unit, or a convenient stand-in for
   "people I trust"? The whole audience model rests on this.
2. What does Eric want from his corpus: use among the bands he plays in,
   a public archive, credit, income, control? The draft assumes the first.
3. Is the public-domain layer a goal or a side effect? It decides whether
   Public is built early or late.
4. Which comes first for players: bringing charts in (import), or modifying
   charts they were given (fork)? The draft assumes import.
5. Is an unauthenticated follower in a jam allowed to see a Bands-audience
   chart the leader is showing? The draft leaves this open.

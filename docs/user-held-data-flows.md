# User-held data: the flows

Status: DRAFT, 2026-09-09. High-level picture of where data moves under
`docs/user-held-data.md`. Read that first; this is the diagram version.
Solid arrows are data that persists somewhere; dashed arrows are data that
exists only for the length of a request or a session.

## The shape

Three kinds of place. The user's storage holds everything that lasts. The
MusicForge server holds nothing past a request or a session. The device
holds a cache.

```mermaid
flowchart LR
    subgraph user["User's storage (Google Drive at launch)"]
        folder["charts/ · renders/ · setlists/ · bands/<br/>settings.json · subscriptions.json"]
    end
    subgraph device["Device (web browser)"]
        app["MusicForge app"]
        cache["Local cache<br/>(last-seen copies, offline)"]
    end
    subgraph server["MusicForge server (no disk)"]
        render["Render service"]
        relay["Groove Sync relay<br/>(URLs + page numbers, session-lifetime only)"]
    end
    app <--> folder
    app <--> cache
    app -. source + key/octave/instrument .-> render
    render -. PDF .-> app
    app -. session code, render URL, page .-> relay
```

## Flow 1: bring a chart

A chart arrives by import (PDF, MusicXML, iRealPro, ChordPro) or is
written in SongForge. Either way it lands as a file in the user's folder.
Nothing touches the server.

```mermaid
sequenceDiagram
    participant U as User
    participant A as App
    participant S as User's storage
    U->>A: drop a PDF / import a file / write in SongForge
    A->>A: parse to a chart file
    A->>S: write charts/<id>.*
    S-->>A: file id (= chart identity)
```

## Flow 2: open a chart in my key

The render is a pure function of source plus key, octave and instrument.
The result is stored beside the chart in the user's folder, so the second
open is a read and the server sees nothing twice.

```mermaid
sequenceDiagram
    participant A as App
    participant S as User's storage
    participant R as Render service
    A->>S: read renders/<id>/<key>-<instrument>.pdf
    alt render exists
        S-->>A: PDF
    else not yet rendered
        A->>S: read charts/<id> source (+ includes)
        S-->>A: source
        A-->>R: source + key + octave + instrument
        R-->>A: PDF (nothing written on the server)
        A->>S: write renders/<id>/<key>-<instrument>.pdf
    end
    A->>A: show PDF, keep in local cache
```

## Flow 3: Eric publishes his book

Eric's repo stays his source of truth. His workflow publishes source,
include files and pre-rendered common keys into a folder in his own
storage, shared by link. Subscribers read it; nobody copies it.

```mermaid
flowchart LR
    repo["Eric's LilyPond repo<br/>(git)"]
    wf["Eric's workflow<br/>(build + prerender)"]
    book["Eric's storage<br/>book/ · source + includes + renders"]
    link["Share link<br/>(unguessable, read-only)"]
    nico["Nico's app"]
    sub["Nico's subscriptions.json"]
    repo --> wf --> book --> link
    link --> nico
    nico --> sub
    nico -. reads live, caches locally .-> book
```

## Flow 4: share a setlist, subscribe to a setlist

One copy, owned by the author, read live by everyone holding the link.
When the owner edits it, subscribers see the edit on their next read.

```mermaid
sequenceDiagram
    participant N as Nico's app
    participant NS as Nico's storage
    participant E as Eric's app
    participant ES as Eric's storage
    N->>NS: write setlists/<id>.musicforge.json
    N->>NS: share by link (read-only)
    NS-->>N: link
    N->>E: hand over the link (any channel)
    E->>ES: append link to subscriptions.json
    E->>NS: read setlist via link
    NS-->>E: current setlist
    Note over N,ES: later: Nico edits, Eric's next read sees it
```

## Flow 5: a band

A band is a folder the owner shares. Members are whoever holds the share.
Band setlists live inside it. Joining is receiving the link and
subscribing. Nothing about the band exists on our server.

```mermaid
flowchart TB
    owner["Band owner's storage<br/>bands/<id>/ · band.json · setlists/"]
    lnk["Share link"]
    m1["Member 1<br/>subscriptions.json"]
    m2["Member 2<br/>subscriptions.json"]
    m3["Member 3<br/>subscriptions.json"]
    owner --> lnk
    lnk --> m1
    lnk --> m2
    lnk --> m3
    m1 -. reads live .-> owner
    m2 -. reads live .-> owner
    m3 -. reads live .-> owner
```

## Flow 6: Groove Sync

The relay is a pointer service. The leader link-shares each render as it
is shown and sends the relay only the URL and the page; followers fetch
the PDF straight from the leader's Drive. The relay never sees the bytes,
followers need no account and no storage (jam mode), and the relay forgets
everything when the session ends.

```mermaid
sequenceDiagram
    participant L as Leader's app
    participant LS as Leader's Drive
    participant R as Relay (server, in memory, session-lifetime)
    participant F as Follower's app
    L->>R: open session
    R-->>L: session code / QR
    L->>F: code or QR (in the room)
    F->>R: join
    L->>LS: ensure renders/<id>/<key>.pdf has an anyone-with-link share
    LS-->>L: URL
    L-->>R: current chart: URL + page
    R-->>F: URL + page
    F->>LS: fetch PDF by URL (no account needed)
    LS-->>F: PDF
    F->>F: show (memory only in jam mode)
    Note over L,F: leader changes chart or page → repeat
    L->>R: end session
    Note over R: URLs and session state discarded
    L->>LS: optionally revoke the session's link shares
```

## Flow 7: package, then Subscribe or Import

A package is a folder (or a zip of one) with a manifest, charts, setlists
and optional renders. The receiver either subscribes (live reference, no
edits) or imports (a copy they own, new ids, a `derivedFrom` link back).

```mermaid
flowchart LR
    sel["Owner selects charts + setlists"]
    pkg["Package folder in owner's storage<br/>manifest.json · charts/ · setlists/ · renders/"]
    zip["Zip of the package<br/>(email, AirDrop, offline)"]
    link["Share link"]
    sub["Receiver's subscriptions.json<br/>(live, read-only)"]
    imp["Receiver's own folder<br/>(copies, new ids, derivedFrom)"]
    sel --> pkg
    pkg --> zip
    pkg --> link
    link -- Subscribe --> sub
    link -- Import --> imp
    zip -- Import --> imp
    sub -. reads live .-> pkg
```

## What never crosses the line

| Data                           | Where it lives     | Ever on our server?          |
| ------------------------------ | ------------------ | ---------------------------- |
| Chart source and uploads       | user's storage     | in a render request only     |
| Rendered PDFs                  | user's storage     | in a render response only; the relay carries URLs, never bytes |
| Setlists, bands, members       | owner's storage    | never                        |
| Settings, history              | user's storage     | never                        |
| Identity                       | provider's OAuth grant on the device | never |
| Groove Sync session (code, URLs, page) | relay, in memory, session-lifetime | yes, then discarded |
| Packages (folder or zip)       | owner's storage, or the receiver's after Import | never |
| Telemetry (no content)         | our side, optional | yes                          |

# LilyPond on device: WebAssembly works, the App Store does not

> Record. The iOS app was retired 2026-11-12; MusicForge is a web app only.

**Status: research, then a spike. Gate 1 (desktop, our 25 renders) passed on 2026-10-01; gate 2 (the iPad) is pending. The results are in the "Spike results (2026-10-01)" section at the end. Nothing was built for MusicForge in the app. The research below, written before the spike, said nothing had been run on an iPad by us or by anyone we could find; see the field result below for the one exception.**

**Field result, added 2026-10-01 after the report was written (Nico and Eric, by hand):** the public demo at https://sightread.github.io/lilypond-wasm/ ran on Eric's iPad Pro (second generation by his account, probably 2018) in Chrome for iPad. It returned the demo's charts in several output formats in about 2 seconds each, mostly under, and Nico judged the speed very acceptable. This answers the start of gate 0 below for that device: the build loads and compiles on an iPad. Eric then tested it in Safari on the same iPad and reported no defects (relayed by Nico, 2026-10-01). Not yet recorded: the iPadOS version, a reload followed by a second compile, and a Home Screen install. Our own charts have still not been run through the build. Statements below that nothing was run on an iPad predate this note.

## Summary and verdict

Running real LilyPond on the device is feasible in the web app and not shippable in a Swift app. A working WebAssembly build of **LilyPond 2.26.0** (the version the server runs) has existed since 2026-09-06 as `@sightread/lilypond-wasm`; on 2026-10-01 a researcher compiled a synthetic lead sheet that uses our hard features (a Scheme engraver, a Scheme-computed `\include`, a page hook that writes a sidecar and renames it) to PDF in **0.43 s** in desktop Chromium, about 1.45 times native. The native iOS route has no technical show-stopper on paper but nobody has ever built Guile 3 for iOS, and it has a legal one: LilyPond is GPLv3 with no exception and many copyright holders, and every GPL app on the App Store is there by its copyright holders' consent, which MusicForge cannot give. The discovery that makes both routes thinkable is the Cairo backend: measured on 25 renders of 21 of our real charts, it produced the same pages, the same page-start passes and the same warnings as today's Ghostscript path, with no child process and no temp files. The evidence favors the PWA route plainly, which is also the route that fits a product whose iOS app is frozen. The one open question that decides it is whether a build that asks for 256 MB of memory up front survives iPad Safari, and that costs minutes to find out. The recommendation is to keep the render server, run a three-gate spike of the WebAssembly build against our real charts, and treat per-user pre-rendering as the fallback if the iPad gate fails.

Evidence levels used throughout: **[real]** measured on our real charts on an Apple M5 Pro (the file `local_measurements.md` in the research notes; 25 renders of 21 Core charts, LilyPond 2.26.0); **[synthetic]** measured by a researcher on a small made-up chart; **[read]** read from source code, license text or documentation; **[estimate]** a researcher's own inference or estimate. Effort figures are all [estimate]. Where the notes disagree, the [real] figure is used and the disagreement is stated.

| | (b) WebAssembly in the PWA | (a) Native library in a Swift app | Pre-render per user | Other on-device engraver (Verovio) |
|---|---|---|---|---|
| Verdict | Feasible on desktop today; iPad unproven | Not feasible as a product; technically plausible, unprecedented | Feasible, no unknowns | Feasible only as a second, different-looking edition |
| Hard blockers | iPad Safari memory and stack limits (untested); three-week-old single-author build | App Store terms versus GPLv3; no Guile-on-iOS prior art; in-process only, so a LilyPond crash is an app crash; platform is frozen | None; but transposing offline to an unfetched key does not work | No usable LilyPond-to-MusicXML exporter exists; house style is lost |
| Effort [estimate] | Spike 2-4 days; 2-4 weeks to production, plus the client port in the table further down | Spike 2-4 weeks; 4-8 more weeks to ship; out-of-tree build forever | Not estimated in the notes; a build pipeline plus client caching | Not estimated; new exporter plus a second viewer |
| Compile time per pass | 0.43 s [synthetic, desktop]; 0.5-0.9 s on desktop for real charts [estimate]; iPad unknown | 0.36-0.62 s without JIT [real, on the Mac]; iPad unknown | None on device | Not measured |
| Download or app size | About 20 MB first use as shipped [synthetic/read]; 9-12 MB after trimming [estimate] | 50-90 MB added to the app [estimate from macOS file sizes] | About 85 MB for all 844 charts in one key and clef | About 2.2-2.3 MB engine plus small data files |
| Legal exposure | Must publish the wasm build's full source; whether the closed client becomes a combined work is unsettled | Whole app becomes GPLv3 and still conflicts with App Store and TestFlight terms | None new | LGPL engine, none of substance |

## Cairo output matches Ghostscript on 25 real renders

Everything below rests on one finding, and it is the best-grounded number in the research. Today's server uses LilyPond's default backend, which writes PostScript and then spawns Ghostscript as a child process. Neither iOS nor a browser can spawn a process. LilyPond's Cairo backend (`-dbackend=cairo`) writes the PDF directly. On our charts **[real]**, all 25 renders on both backends exited 0, and page counts, pass counts, the pass loop's final decision, every page-start sidecar and every warning line were identical. Fourteen of the 25 renders ran a second pass and one ("Baby, It's Cold Outside") ran a third, the same on both backends. Five raster pairs read side by side were indistinguishable, including a transposed bass-clef render and an alternate-lyrics render. The worst page differed in 1,092 of 966,763 pixels at 100 dpi, traced on that one chart to anti-aliasing of thin lines. With Cairo a private temp directory stayed empty and no child process appeared; with the default backend and no `gs` on the path the compile fails. The upstream documentation still calls Cairo incomplete, listing PDF outlines, `-dembed-source-code` and SVG `output-attributes` as unsupported (https://lilypond.org/doc/v2.26/Documentation/changes/major-changes-in-lilypond), and none of the three matters to chart viewing.

Four differences between the backends are real and one of them touches our code **[real]**. Cairo's page box is 596 x 842 pt where the default backend writes 595.28 x 841.89 pt, which matters to anything that measures crop bounds against an exact page size. Every Cairo PDF carries one outline entry whose title is a single space. Text extraction from a Cairo PDF also yields music glyphs as private-use characters. The Producer field differs.

The notes disagree in several places, and in each case the [real] measurement should be preferred over the [synthetic] one.

| Question | Synthetic-chart figure | Real-chart figure (preferred) |
|---|---|---|
| Cairo PDF size relative to the default backend | 68% larger on one chart (240,653 versus 143,548 bytes) | Smaller in 24 of 25 renders; ratio min 0.57, median 0.70, max 1.11 |
| Cost of turning Guile's JIT off | About +25% (0.31 s to 0.38-0.39 s) | 1.25x to 1.45x per process, median 1.37x; a near-constant 104-127 ms; 1.21x on the per-chart work in a warm process |
| Memory growth when one process compiles many files | About 3 MB per extra file over 5 identical files | About 11 MB per extra compile of a 4-page chart, 121 MB to 333 MB after 20, no plateau |
| Marginal time for one more chart in a warm process | About 0.15 s | 318 ms with JIT, 384 ms without, for a 4-page chart (515 ms and 631 ms as fresh processes) |
| PDF outlines under Cairo | Documentation says unsupported; one local test found an outline | Every Cairo PDF has one blank outline entry |

One discrepancy has no explanation and is a parity question for the spike: on the same synthetic source the WebAssembly build wrote a **36,878-byte** PDF and native Cairo wrote **139,011 bytes** **[synthetic]**. The researcher's guess is font embedding or subsetting; nobody checked. On our real charts the embedded fonts are always the same 13 (C059, Nimbus Sans, seven Emmentaler sizes), all from LilyPond's own `fonts/otf` directory **[real]**, so the check is a `pdffonts` comparison and a raster diff. A smaller disagreement: the package's README says "at 38MB the package is quite heavy" and that it is "quite slow" (https://github.com/sightread/lilypond-wasm/blob/main/README.md), while the npm registry reports 31.6 MB unpacked for 0.1.2 and the measured compile ratio was 1.45x; the researcher's reading is that "slow" refers to the 14-second first load.

## The WebAssembly build compiles in 0.43 s on desktop and is three weeks old

**Verdict: feasible on desktop today, conditional on an iPad test that nobody has run.**

Between July and September 2026 three independent builds of real LilyPond with libguile 3.0 in WebAssembly were published; as recently as 2025-04-12 a LilyPond maintainer expected Guile to be the hard part (https://www.mail-archive.com/lilypond-devel@gnu.org/msg82665.html). The one that fits is https://github.com/sightread/lilypond-wasm: LilyPond 2.26.0, Guile 3.0.11, Emscripten, PDF through Cairo, no Ghostscript, runs in a Worker, accepts virtual files and include paths. The repository was created 2026-09-06, last pushed 2026-09-26, has 3 commits, 1 star, one author, and is GPL-3.0; npm package `@sightread/lilypond-wasm` is at 0.1.2. Its build script pins and hash-checks every dependency, applies six small patches to dependencies and none to LilyPond, and takes about 40 minutes on an M1 (https://github.com/sightread/lilypond-wasm/blob/main/DEVELOPMENT.md) **[read]**. The other two builds are Hacklily's (LilyPond 2.27.1, published "as-is, to show that it is possible", https://github.com/jocelyn-stericker/hacklily/blob/main/lilypond-wasm/README.md) and a WASI build that is SVG-only and four times larger (https://github.com/hlolli/lilypond-wasm). None is supported upstream, none has an independent review or a known production user.

**Compile time.** Against the public demo at https://sightread.github.io/lilypond-wasm/ in desktop Chromium on the M5 Pro **[synthetic]**: a 32-bar one-page lead sheet with chord names, lyrics, a music function, a Scheme engraver, a Scheme-built `\include` and a `page-post-process` hook that writes and renames a sidecar compiled to PDF in 427-434 ms warm, 638 ms for the first compile in a new worker, and the sidecar came back beside the PDF. Native Cairo on the same source took 293-298 ms, a ratio of about **1.45x**. The build has no JIT, so that ratio already includes the JIT-off penalty. The SVG backend took 2.1 s and is not the path to use. For our real charts the researcher's **[estimate]** is 0.5-0.9 s per pass on desktop; applying 1.45x to the [real] native Cairo range of 254-494 ms gives 0.37-0.72 s. A multi-page chart needs two passes and occasionally three, and each pass is a full compile, so a whole render is one to three times that. For an iPad there is no number at all: the researcher's guess is that M-series iPads land near desktop and older A-series iPads run 1.5 to 3 times slower.

**Download size.** The release assets are `lilypond.wasm` at 15.27 MB (3.49 MB with brotli) and a gzip data pack of 15.91 MB that unpacks to 70.1 MB (https://github.com/sightread/lilypond-wasm/releases/tag/v0.1.2) **[read, measured from the assets]**. GitHub Pages serves the two at about 20.6 MB combined. The first-ever load, including download, unpack and one tiny compile, took **14.3 s** on desktop broadband **[synthetic]**. Of the unpacked pack, 44.7 MB is Guile's full compiled-module cache; the real-chart measurement saw a native compile map only 81 of Guile's 344 module files (12.2 MB) **[real]**, so trimming is promising, and the researcher's **[estimate]** is 9-12 MB over the wire after trimming. That estimate is untested, and Guile's check of bytecode file times is the known trap when a pack is rebuilt. Our own sources add little: Core is 3.6 MB on disk for 844 charts (one note counted 2.2 MB of file bytes; the gap is consistent with filesystem block rounding) and the shared Include tree is about 250 KB. Both engine files exceed the service worker's 6 MiB per-file precache limit and would need runtime caching or chunking.

**Hard blockers and risks.** All of them are about iPad Safari and all are untested. The build requests **256 MB of initial memory** and unpacks the 70 MB pack into an in-memory filesystem (https://github.com/sightread/lilypond-wasm/blob/main/build/build.sh) **[read]**; a 2024 WebKit bug recorded only 300-500 MB reliably allocatable after a reload on iOS 17 devices, and it is unconfirmed which release carries the fix (https://bugs.webkit.org/show_bug.cgi?id=269777, https://bugs.webkit.org/show_bug.cgi?id=269937). Safari's call-stack limit already bit one of the other builds, which needed a `wasm-opt` pass to run in Safari at all (https://github.com/kyorohiro/lilypond-wasm/blob/HEAD/wasm/README.md). Peak browser memory and growth over repeated compiles in one worker are unmeasured; natively, one process grew 11 MB per compile **[real]**. Lockdown Mode turns WebAssembly off. Safari deletes script-written storage, including service worker caches, after seven days of Safari use without interaction, and Home Screen web apps keep their own counter (https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/, https://webkit.org/blog/14403/updates-to-storage-policy/); offline at gigs therefore depends on the Home Screen install whatever the rendering design. In the build's favor, it uses no threads and no SharedArrayBuffer, so it needs no cross-origin isolation headers, which matters for a site with Google sign-in. Beyond the platform, only one synthetic chart has been through it; our include tree, our custom engravers and the multi-pass loop have not, and function-pointer signature traps are the known failure class on untested code paths. The supply-chain posture should be to rebuild from the script, not to ship a binary from a one-star package.

**Effort [estimate].** A spike is 2-4 days. Productionizing is 2-4 weeks: our own reproducible build, a trimmed data pack, lower initial memory, lazy loading and caching that fits the service worker, parity tests against the server's PDFs, and a server fallback. That figure does not separately count the client port below, which exists because neither client holds `.ly` source today and the server does more than run LilyPond.

| Moves from server to client | What it involves |
|---|---|
| Sources | Core (3.6 MB, 844 charts), Include (about 250 KB) and `page-start-clef-key.ily`, laid out so Core's `../Include/` resolves; a cache and an invalidation rule when Eric's repo changes |
| Wrapper generation | The key and octave arithmetic that sets `whatKey`, `bassKey`, `whatClef` and the option variables is Python on the server; it must be ported and kept in step |
| Pass loop | Up to three compiles; the sidecar from one pass is read and fed into the settings file of the next. In the wasm API each pass is a separate call and the sidecar goes back in as a virtual file; untested end to end |
| Crop measurement | Done with PyMuPDF on the server; a client replacement was not researched, and Cairo's 596 x 842 pt page box differs from today's |
| Fallback and identity | The server path stays for devices where the engine cannot load; PDFs from the two paths differ in page box, outline and bytes |

Shipping Core to every client also puts Eric's source files on users' devices for the first time. That is this writer's observation, not a research finding, and it is his call.

**Legal exposure.** This is a survey of license texts and published positions, not legal advice. LilyPond is GPLv3-or-later with no linking or `\include` exception (https://gitlab.com/lilypond/lilypond/-/raw/master/LICENSE). Serving the wasm file to browsers is conveying it, so the complete corresponding source must be offered beside it: LilyPond, the patches, the build scripts and every statically linked library (https://www.gnu.org/licenses/gpl-faq.html#UnreleasedMods, https://www.gnu.org/licenses/gpl-3.0.txt). That is ordinary and has no store terms in the way. The open question is whether MusicForge's closed client and the GPL module are one program or two. The FSF says separate programs communicate "at arms length" through mechanisms like pipes and sockets and that the line is "a legal question, which ultimately judges will decide" (https://www.gnu.org/licenses/gpl-faq.html#MereAggregation). A Worker that receives text and returns PDF bytes resembles that description, and LilyPond is a pre-existing standalone program; against it, the FSF treats in-page calls to GPL JavaScript as possibly one work, and bundling the module into the app's build weakens the separation. No FSF, SFC or law-firm analysis of the Worker boundary was found, and community practice ranges from an MIT wrapper around a GPL core (https://github.com/ffmpegwasm/ffmpeg.wasm/issues/107) to licensing the whole thing under the copyleft license. The configuration closest to the FSF's description is a separately fetched, separately licensed, replaceable module driven by a narrow text-in, bytes-out protocol **[estimate]**. The PDFs themselves are not at issue: the music font carries an explicit embedding exception, the URW text fonts are AGPL with an exemption for embedding in PDF, and the FSF's general position is that output is not covered. That exemption names PostScript and PDF and not SVG, a second reason to stay on PDF (https://raw.githubusercontent.com/ArtifexSoftware/urw-base35-fonts/master/LICENSE).

## A native iOS build is unprecedented and collides with App Store terms

**Verdict: not feasible as a product route. Technically plausible, with every obstacle having a workaround on some other platform and none demonstrated on iOS.**

**What is not a blocker.** Ghostscript is gone with Cairo, which also removes an AGPL dependency. Guile's JIT, which iOS forbids, can be compiled out with `--enable-jit=no` (https://codeberg.org/guile/guile/src/tag/v3.0.11/NEWS) **[read]**, and on our charts that costs 104-127 ms per process **[real]**. Compiled Scheme files carry no CPU or OS field and no executable segment (https://codeberg.org/guile/guile/src/tag/v3.0.11/libguile/loader.c) **[read]**, so files built on a Mac should load on a device; LilyPond's own Windows release already ships Linux-built bytecode. Memory is small: 83-121 MB peak per compile **[real]**. The whole stack at our exact versions cross-compiles for 64-bit ARM Android in Termux (https://github.com/termux/termux-packages/blob/master/packages/lilypond/build.sh), which says nothing about the two iOS-specific rules, since Android allows both subprocesses and JIT.

**Hard blockers.** First, no evidence was found that anyone has built Guile 3.0 for iOS, and LilyPond's maintainers state "Build natively, avoid cross-compilation" with Windows as the single exception (https://gitlab.com/lilypond/lilypond/-/blob/v2.26.0/release/binaries/README.md). That exception needed nine backported Guile patches. Second, iOS cannot spawn a process, so LilyPond must run inside the app, and it is not a library: `main` ends in `exit`, and its own source says session isolation between files "relies on cooperation" (https://gitlab.com/lilypond/lilypond/-/blob/v2.26.0/scm/lily.scm) **[read]**. A public Scheme loop, `lilypond-all`, returns instead of exiting and is the plausible entry point, but an abort inside LilyPond would take the app down, and the 11 MB-per-compile growth measured in a long-lived process **[real]** becomes the app's problem. Third, the default 512 KB stack of an iOS secondary thread is too small for a program tested on an 8 MB stack, a cheap fix but one more unverified item. Fourth, and decisive, is the license.

**Legal exposure.** Linking LilyPond into the app binary is the FSF's clearest case of one program, so the whole app would have to be GPLv3-compatible, which rules out the closed FirebaseAnalytics binary (https://github.com/firebase/firebase-ios-sdk/blob/main/README.md). Releasing the app under GPLv3 would still not cure the store problem. The FSF's 2010 position, stated to cover all GPL versions and never retracted, is that Apple's Usage Rules are "further restrictions" the GPL forbids (https://www.fsf.org/blogs/licensing/more-about-the-app-store-gpl-enforcement); Apple's terms as of September 2026 still grant a "nontransferable license" bounded by those rules (https://www.apple.com/legal/internet-services/itunes/us/terms.html). The other reading exists: Signal's founder wrote that it is the FSF's interpretation that creates the conflict (https://github.com/signalapp/Signal-iOS/issues/155). But every GPL-family app found on the store, including Signal, Mastodon, Nextcloud and Element, is there because its copyright holders own everything, take a CLA, or published a waiver. LilyPond has individual copyright holders across thirty years and no CLA, so any one of them could do what a VLC developer did in 2010, and Apple's observed response is removal (https://www.fsf.org/blogs/licensing/vlc-enforcement). TestFlight's tester terms are stricter than the store's, with flat bans on modifying, copying and distributing (https://www.apple.com/legal/internet-services/itunes/testflight/sren/terms.html). EU alternative distribution drops the store's license schedule and is the most plausible GPL-compatible channel on the contract text, but it reaches only the EU, Japan and Brazil, and no authority has analysed it. No LilyPond developer statement on any of this was found. Whether App Review would object to an embedded Scheme interpreter evaluating chart files was not researched.

**Effort, time and size.** The researcher's **[estimate]** is 2-4 weeks to get one real chart rendering on one iPad, mostly cross-building about 17 static libraries plus Guile and LilyPond, then 4-8 weeks for the embedding entry point, crash containment, soak testing and packaging, then an out-of-tree build to re-run at every LilyPond or Guile release. Expected compile time is the no-JIT Cairo column, **358-621 ms per pass on the M5 Pro** **[real]**, or about 385 ms for a 4-page chart in a warm process; iPad figures are unknown. App size, using macOS arm64 files as a proxy, is 89.8 MB with everything installed and without Ghostscript, 48.2 MB if trimmed to what one compile was seen to load **[real sizes; the trimmed total is an untested inference]**.

The route also asks for new work on a platform the project decided on 2026-09-14 to decommission. The only reason to revisit it would be a wrapper around the web build, which inherits the same license question for the GPL module.

## Pre-rendering keeps fidelity; other engravers give it up

**Pre-rendering** is the safe alternative. A sample of 24 existing wrappers on the default backend gave a median PDF of 98.8 KB and 0.39 s per compile **[real]**. One user's slice, every chart in one key and clef, is about **85 MB** for 844 charts; twelve keys by two clefs is about 2.0 GB and 20,256 PDFs; a fuller matrix with four clefs, three octaves and options is 12-16 GB. Safari's quota since version 17 is up to 60% of disk per origin (https://webkit.org/blog/14403/updates-to-storage-policy/), so quota is not the constraint; eviction is, as above. Fidelity is exact because these are the same PDFs. What it does not do is remove the render step: the server becomes a build job, a change to the shared Include tree re-stales every PDF, and a musician who changes key or instrument without signal gets nothing unless that slice was fetched earlier. Gzipped SVG would be about nine times smaller (6-16 KB per chart), but LilyPond's SVG embeds no text fonts, and a rendered page cannot be transposed in the browser because a key change alters accidentals, spacing, system height and page count. No effort estimate was made.

**Other on-device engravers** change the product. Verovio 6.3.0 is LGPL, actively maintained, about 2.2-2.3 MB compressed, and transposes notes, key signatures and chord roots itself (https://book.verovio.org/advanced-topics/transposition.html); abcjs and OpenSheetMusicDisplay are smaller and simpler. Every app found that transposes notated melody on device holds semantic data and re-engraves it with its own engine, and apps that hold PDFs do not transpose. But these engines read MusicXML, MEI or ABC, and no production-grade exporter from LilyPond exists: python-ly's own documentation says music created with Scheme cannot be exported (https://github.com/frescobaldi/python-ly/wiki/Export-LilyPond-to-MusicXML), and the in-LilyPond exporter is self-described pre-alpha and was last pushed on 2023-10-17 (https://github.com/openlilylib/lilypond-export). The house style, including the custom chord-name formatting and the ambitus engraver, would be approximated or dropped, and musicians would see two different editions on screen and in print. No engine was run against any of our charts; this paragraph is [read] and [estimate] throughout.

## Conclusion: one recommendation and a three-gate spike

The question changed during 2026. Until July the honest answer to "can LilyPond run on the device" was that the maintainers thought Guile would be too hard; three people then did it within ten weeks, at least one of them openly with AI coding agents. The remaining uncertainty is no longer whether it can be built but whether a young single-author build holds up on an iPad, and the legal picture has inverted the original ordering of the question: the Swift route, asked about first, is the one the license closes, and the web is the one place GPL software can be delivered to an iPad with no store terms in between. A side result is usable now regardless of the decision: on the server, the Cairo backend was 66-130 ms faster per compile and produced smaller PDFs on 24 of 25 real renders, at the price of the page-box and outline differences listed above.

**Recommendation: keep the render server as it is, and run the WebAssembly spike below against our real charts. Do no iOS native work. If the iPad gate fails, fall back to pre-rendering each user's slice with the server as the long-tail renderer.**

The spike is one static test page outside the app, loading `@sightread/lilypond-wasm` 0.1.2 in a Worker with the Include tree, `page-start-clef-key.ily`, and the 21 Core files and 25 wrappers already used for the real-chart measurements. The pass loop is driven by hand. The researcher's estimate for the whole spike is 2-4 days. Run the gates in order and stop at the first failure. The time thresholds in gate 2 are this writer's proposal and should be set by Nico before the run.

| Gate | What to do | Pass | Fail |
|---|---|---|---|
| 0. Does it start on an iPad (minutes) | On the oldest iPad in use, open https://sightread.github.io/lilypond-wasm/ in Safari and compile the demo's default score, to PDF if the page offers the choice (the researcher drove the demo by script and did not record its controls). Reload the page and compile again. | Rendered output appears both times | The tab reloads, shows an out-of-memory or stack error, or never finishes. Then the build needs a lower initial memory before anything else is worth doing |
| 1. Our charts on desktop (about a day) | Compile all 25 renders through every page-start pass in desktop Chrome | All 25 succeed with the same page counts and the same sidecar contents per pass as the recorded native Cairo run; `pdffonts` lists the same 13 fonts; rasters differ from native Cairo by no more than the 0.11% of pixels seen between the two native backends | Any trap, any missing glyph or font, any different page start, or an unexplained size gap like the 37 KB versus 139 KB case |
| 2. Our charts on the iPad (about a day) | Same page on the same iPad, in a Safari tab and as a Home Screen app. Run the 25 renders four times in one session without reloading, then once in airplane mode | 100 compiles complete with no tab kill; a full render including all passes takes a median of 2 s or less and 5 s or less for the three-pass chart; the airplane-mode run works | Any crash or reload, memory growth that ends the session, times over the thresholds, or no offline compile |

Passing all three gates justifies the 2-4 weeks of production work and the client port. Failing gate 0 or gate 2 is a clear answer too, and it costs days, not the months the native route would take to reach the same knowledge.

## Spike results (2026-10-01)

The spike harness is under `tools/spike/lilypond-wasm/` on branch `spike/lilypond-wasm`. It runs `@sightread/lilypond-wasm` 0.1.2 on the 25 renders used for the real-chart measurements above. Counted from `charts.json`, those 25 renders use 19 distinct Core files; the "21" in the text above is a miscount of this same sample, with the pass loop driven by our own code. All timings below are one run each on one laptop (the native and wasm runs were on the same laptop), not repeated trials, so the differences between them are not tested for noise. The comparison baseline is native Cairo, as the Cairo section above explains.

**Gate 1 passed on 2026-10-01 (desktop). Gate 2 (the iPad) was run the same day: it failed with the engine hosted as the package publishes it, and passed its soak and time thresholds with one change to the hosting. The offline check was repeated after that change and passed.**

### Gate 1: 25 of 25 passed the headless comparison

Each wasm render was compared with the native Cairo render of the same chart on: the pass list and the page starts each pass wrote to its sidecar; the pass loop's final action; the shipped pass; page count; PDF byte size; the names of the embedded fonts; and every page rasterized at 100 dpi.

- Worst pixel fraction across all 25 renders: 0.0. Every page of every render was pixel-identical at 100 dpi, against a limit of 0.0011 (0.11%).
- Embedded fonts: the font name sets were equal in all 25 (6 to 12 fonts per chart; each chart embeds only the fonts it uses, and the native shipped PDFs of all 25 together list the 13 names stated above, counted by `pdffonts` with subset prefixes stripped).
- Page counts: 1 to 4 pages; all 25 matched native.
- Pass pattern, the same in native and wasm: 11 renders took one pass, 13 took two, one took three. The three-pass chart is 01-baby-cold; it ended with final action `covered` on pass 3 in both, and the other 24 ended `done`. No render hit the cap, a revert or the fallback.
- No chart trapped and none failed to compile (the Node wasm run of 2026-10-01, `out/wasm/results.json`; the browser runs below also had no failures).
- PDF size, wasm over native, shipped pass of each chart: minimum 0.99948, median 1.00005, maximum 1.00035. The largest absolute difference was 51 bytes, 0.052% of that chart. Native PDFs ran from 39,794 to 152,485 bytes.

The 37 KB versus 139 KB gap seen above on a synthetic chart does not appear on the 25 real charts: wasm and native PDFs agree to within 51 bytes each. The data here supports only that. The synthetic chart was not re-run and no cause for its gap was tested.

The comparison is not vacuous. A review of the comparison measured it on 2026-10-01: two different charts differ in about 9-10% of pixels, and a one-pixel shift of the same chart differs in 1.6%, against the 0.11% limit. A real regression would have shown.

### Wasm in Node: timings

Node wasm run and native baseline, each one run on the same laptop on 2026-10-01 (`out/wasm/results.json`, `baseline.json`; 40 passes in each):

- Engine load in Node: 687 ms in the first single-chart run and 680 ms in the 25-render run.
- Per pass: wasm median 605.5 ms (range 435 to 900, mean 618); native median 409.5 ms (range 266 to 553, mean 390). The ratio of medians is about 1.48, close to the 1.45 seen on the synthetic chart.
- Per full render (all passes summed): wasm median 1,002 ms, maximum 2,036 ms; native median 656 ms, maximum 1,236 ms.

### Desktop browser

The browser was Chrome 154 driven by Playwright (the run 2 report calls it headless Chromium; the other reports do not say), user agent `Chrome/154.0.0.0` on macOS (the UA string reports Macintosh), serving the built site from http://localhost:5190. The runs were made on different builds of the page as fixes landed; the figures are labeled by run. Runs 1 to 3 compared metadata only; the 2% byte check below was added before run 4.

- Run 1, build 20261001T202813 (first page): engine load 646 ms; full render median 968 ms, maximum 2,189 ms; one pass median 523 ms; 25 of 25 matched native (metadata only).
- Run 2, build 20261001T203514 (service worker added, server stopped): engine load 634 ms; full render median 921 ms, maximum 1,972 ms; one pass median 508 ms; 25 of 25 (metadata only).
- Run 3, build 20261001T204149 (after the stale-code fix, server stopped): full render median 935 ms, maximum 1,765 ms; 25 of 25 (metadata only). Engine load and the single-pass median were not reported for this run.
- Run 4, build 20261001T205232 (after the pre-deploy fixes, the latest; server stopped): engine load 407 ms; 25 of 25 matched, the only run with the byte check. That 407 ms sits next to 634-646 ms in runs 1 and 2; the reports do not say why, the runs are not like for like, and the difference was not investigated. The final fix report gives no render medians for this run, so the render timings are not measured for the latest build. Run 3 is the latest with render timings, and it carried the metadata-only check.

What "matches native" means in the browser, runs 1 to 3: pass and page-start metadata equal to the native baseline (locations in, sidecar pages and starts, final action, shipped pass). For run 4 a second condition was added: every pass's PDF byte size within 2% of the native pass, with the same pass count and no empty PDF. Neither is a pixel comparison; pixels were compared only in the headless gate 1 above. In run 4 the largest byte difference from native was 0.052% (23-lush-life-F-bass, pass 1: 98,581 against 98,632 bytes), nowhere near the 2% tolerance.

Offline: with the local server stopped, reloading the page, loading the engine and running all 25 renders gave 25 of 25 (runs 2, 3 and 4). The status text "Offline ready." was recorded in runs 2 and 4; run 3's report recorded only the 25 rows and zero not matching. The machine was still online, so this proves that the service worker served the site with the server down, not that the network was off. Real Airplane Mode is a gate 2 check.

Reload and redeploy, as built: the page HTML is fetched network-first and everything else cache-first. After a redeploy a reload briefly pairs new HTML with old cached scripts, so each build stamps its code and refuses to run when it differs from the page's build. It reloads itself once when the new worker takes control. In the 2026-10-01 test, one user reload after a rebuild settled on the new build within about 6 seconds with no manual step. A reload during a run keeps the rows already made: results are stored per session and earlier sessions are carried forward (tested at 35 rows).

### Gate 2: failed as published, passed with the module compiled once

All runs are from 2026-10-01 on Nico's iPad (model not stated; screen 1024×1366; iPadOS 26.7 per the Chrome user agent; the Home Screen app reports Safari 26.6.2), against https://lilypond-spike-site.vercel.app. Nico uses Chrome on the iPad, so the tab runs were in Chrome; a Safari tab was not run. Each line below is one run, not repeated trials. Raw results are in `tools/spike/lilypond-wasm/ipad-results/`. "Matches native" is the browser check described above (metadata plus PDF byte size within 2%), not a pixel comparison.

**As published (build 20261001T210244): failed.** The package hosts the engine in one long-lived Web Worker and builds a new engine instance for every compile, which fetches and recompiles the 15 MB `lilypond.wasm` each time.

| Run | Renders / compiles | Not matching native | Full render, matching rows |
|---|---|---|---|
| Chrome tab, Run 25 then Soak 4 × 25 | 125 / 199 | 1 | median 1,778 ms |
| Home Screen app, 25 renders in Airplane Mode (page loaded online) | 25 / 40 | 0 | median 1,811 ms, maximum 3,460 ms (the three-pass chart) |
| Home Screen app, cold start in Airplane Mode, then 200 renders | 200 / 245 | 124 | median 1,154 ms |

- Passed: no tab kill or reload in any run; a cold start from the Home Screen in Airplane Mode loaded the engine and rendered; times were inside the thresholds while the engine was healthy.
- Failed: the engine degrades inside one page session until every compile crashes. In the 200-render Home Screen run the failures per round of 25 were 0, 0, 8, 17, 24, 25, 25, 25; the first crash was the 89th compile. Successful passes slowed down as the session went on.
- Every crash fails loudly: no PDF, and the pass loop records it. A crash on pass two ships the pass-one PDF.

**Follow-up experiment (build 20261001T215300), Home Screen app, online.** The page hosts the engine in its own worker with two independent switches: compile the module once and hand it to every engine instance, and replace the worker every 25 compiles.

| Mode | Renders / compiles | Not matching native | Full render median | Three-pass chart | One pass median, by round |
|---|---|---|---|---|---|
| `current` (as published, the control) | 100 / 158 | 7 | 1,585 ms | 3,113 to 3,249 ms | 948, 971, 1,017, 1,004 ms |
| `reuse-module` (module compiled once, one worker) | 200 / 320 | 0 | 1,128 ms | 2,065 to 2,413 ms | 629 to 639 ms in all eight rounds |
| `reuse-and-recycle` (module compiled once, 13 workers) | 200 / 320 | 0 | 1,199 ms | 2,097 to 2,451 ms | 654 to 691 ms in all eight rounds |

- The control failed again: 7 failures in rounds 3 and 4, the first at compile 95. Every one is `RangeError: Maximum call stack size exceeded.`, in the same Guile recursion each time (22 frames of one function under `scm_memoize_expression`). It is a native stack overflow, not a memory fault.
- Compiling the module once removes the failure with no worker recycling: 320 compiles in one worker, no crash, and a flat pass time. It is also about a third faster per pass than the control's first round (634 against 948 ms), the cost of recompiling the module on every compile. Compiling the module took 66 ms.
- Against the gate's thresholds (median full render 2 s or less; 5 s or less for the three-pass chart), `reuse-module` gives 1,128 ms and at most 2,413 ms.
- Recycling the worker adds about 100 ms per new worker (one took 1,134 ms). `recycle-worker` alone was not run, so whether recycling alone would also have worked is unknown; it is not needed.
- Why recompiling per compile overflows the stack is not established. The working guess is that WebKit runs out of room for compiled code and falls back to an execution tier that uses more native stack per call; nothing here tests that.
- Desktop Chrome, same build, two rounds per mode (50 renders, 80 compiles): 50 of 50 in all four modes.

Offline with the module compiled once: in the Home Screen app, opened in Airplane Mode after one online visit, mode `reuse-module`, Load engine then Run 25 gave 25 renders and 0 not matching native. This is Nico's report of the page's summary line on 2026-10-01; the results JSON was not saved.

Not done:

- No Safari tab run, one iPad, and the longest session was 320 compiles.
- A first attempt at the control, abandoned mid-soak, was lost (the app was closed before the results were copied); Nico saw 11 failures within its first 100 renders.

### What had to change to make our charts compile

Nothing in the chart sources, and nothing in the engine to compile them (gate 1). To survive a long session on the iPad (gate 2), the hosting changed: the page runs the package's `compile()` in its own worker instead of the package's, and the site's copy of the package's `src/runtime.mjs` gets one added line, `instantiateWasm: globalThis.spikeInstantiateWasm` in the `createLilyPond()` options, so every engine instance is made from one compiled module. The line is applied at build time by `build-site.mjs` and marked as a modification. The relative `../Include/` includes resolved inside the wasm build's virtual filesystem as the sources were laid out; no `includePaths` setting was needed; and no chart trapped (the Node run and every browser run above; the README records "Changes needed to run in a browser: none").

### Plan defects found and fixed during the spike

These were defects in the spike plan, all fixed in the harness. Some were fixed after runs 1 to 3 and before run 4:

- The baseline script built each pass's PDF path with `Path.with_suffix`, which dropped the `.passN` part: every recorded PDF size was 0 and no shipped PDF was written. Fixed, baseline regenerated.
- Tapping Load after a reload overwrote the stored results of the killed session with an empty one. Fixed by carrying earlier sessions forward.
- After a redeploy the first load ran old scripts under the new build id. Fixed by the code-build stamp and the single automatic reload described above.
- The page lacked the Home Screen meta tag, so the Home Screen check could have run in a Safari tab and still passed. Fixed.
- The browser "matches native" compared metadata only. Fixed by adding the 2% PDF byte-size check.
- Results could not prove device or offline state. Fixed by recording touch points, screen, pixel ratio, online state at load, worker control and a per-row online flag.
- The worker cached non-ok navigation responses. Fixed.
- The built site serves 19 distinct Core files, not the 21 the plan and the text above counted (counted from `charts.json`; several renders share a Core file).

### Limits of this spike

- The fallback path is simplified. A failure at pass two or later ships pass one, in both the native baseline script and the JS loop, where `app.py` ships the last good or covering pass. No chart of the 25 hit that path. A production port must mirror `app.py`.
- The wrapper port covers only an explicit written key and clef and a subset of the server's string parameters. The auto-octave rule and the concert-to-written arithmetic were not ported.
- The real browser floor is iPadOS 16.4, because the engine uses `DecompressionStream`; it is not ES2020. This is from reading the engine source; not tested on an older iPad.
- Offline engine loading on WebKit depends on a dedicated worker's fetches going through the service worker. It worked in the Home Screen app with the as-published hosting and with the module compiled once (gate 2).
- The baseline is native Cairo, per the Cairo section above, not today's Ghostscript path.

### Verdict

This is the spike's answer, not the product decision; that is Nico's and Eric's.

The build renders our real charts identically to native LilyPond (gate 1), and on the iPad it holds up for a 200-render session at about 1.1 s per chart once the module is compiled once instead of on every compile (gate 2). As published it does not: it crashes within about 100 compiles. It also works offline from the Home Screen. The remaining unknowns are the ones listed under "Not done" above, and a 320-compile session on one iPad is evidence, not proof, of a long gig.

If production work goes ahead, it starts with:

1. Hosting the engine ourselves with the module compiled once, and reporting the per-compile recompilation upstream (https://github.com/sightread/lilypond-wasm) so the one-line change does not have to be carried as a patch to a GPL file.
2. Widening gate 2: a Safari tab, the oldest iPad in use, and a longer soak.
3. Porting what the spike simplified: the real fallback path of `app.py`, the auto-octave rule and the concert-to-written arithmetic (see "Limits of this spike").

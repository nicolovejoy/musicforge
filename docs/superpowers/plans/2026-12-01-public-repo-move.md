# Move to a public repo

Ruled by Nico, 2026-12-01: a fresh public repo with no history, this week, no rush. No licence for now (all rights reserved, one README line). People-facing notes move to a private repo, `musicforge-ops`. Eric agreed to going public earlier.

**Platform:** neither Web nor Backend; repo and tooling only. No user sees a change.

## Why a fresh repo and not a flip

- An issue on the current repo carries a PDF from a published fake book as an attachment. A flip makes it a public download.
- `docs/comms-log.md` holds about twenty testers' personal addresses and `docs/data/2026-09-24-user-activity-14d.md` holds per-person activity. Both stay in history after a delete.
- About 2,400 commits carry Nico's personal addresses as author.

## The three repos afterwards

| Repo | Visibility | Holds |
|---|---|---|
| `nicolovejoy/musicforge` (new) | public | the code, design decisions, specs, plans; people by role only |
| `nicolovejoy/musicforge-ops` (new) | private | the comms log, usage reports, the People and Test rig blocks, the current-state block, issues that name a person or describe a hole |
| `nicolovejoy/musicforge-archive` (today's repo, renamed) | private, frozen | all history, every issue and PR up to the move |

The new repo takes the name `musicforge`, so local paths, the Vercel project, Eric's workflows and other repos' links keep working by name. Old issue numbers resolve in the archive.

## Inventory (taken 2026-12-01)

Light: the repo has no Actions secrets or variables, no webhooks, no deploy keys, no branch protection. Collaborators: Nico and Eric. 92 open issues, 4 open PRs.

To repoint:
1. Vercel's git link (production on `main`, the preview host's branch pin).
2. Eric's two workflows (`update-catalog.yml`, `publish-bundle.yml`), which check out musicforge `main`. By name they keep working; a token they use for a private checkout can go.
3. Local clones: the laptop.
4. prompt-lab's health targets and handoff manifest; the selected-projects manifest.

## Phases

### 1. The sweep (a dry run first)

A script, `tools/public_sweep.py`, that prints what the public tree would drop or change and writes nothing unless `--apply`. It works on an exported copy of `main`, never the checkout.

Drop from the public tree (moved to `musicforge-ops`):
- `docs/comms-log.md`, `docs/comms.md`
- `docs/data/2026-09-24-user-activity-14d.md`
- From `CLAUDE.md`: the whole current-state block, with People and Test rig. Done 2026-12-01 (phase 2).

Rewrite in place:
- Real addresses in tests become `@example.com` addresses: 45 in 14 files on the first dry run (2026-12-01), nearly all Nico's own personal address, three of them other people's. One is in a source file, `frontend/src/utils/feedbackErrorMessage.ts`, and is edited by hand first (to a musicforge.org address) so the app's text does not change at the sweep.
- Testers' names in `docs/superpowers/` (18 files), `docs/roadmap.md`, `docs/decisions.md`, `docs/system-flows-launch-mvp.md`, `docs/musicxml-import-feasibility.md` and `tools/smoke/` become roles ("a bass player on an Android tablet"). Eric stays named as the content owner: his repo is public and he agreed.
- Account names of the smoke rig stay out; the rig's README moves to ops.

Read by a person, not a script:
- Every doc that lists a known gap in the rules or the backend gates. Each either gets fixed first, or its note moves to an ops issue.
- Chart content in fixtures: nothing in copyright is shipped as a fixture.
- The admin uids in `firestore.rules` and `app.py` stay (a uid is not a secret) unless Nico rules otherwise.

Pass: gitleaks clean on the swept tree; `git grep` for the address pattern and the tester names returns only `@example.com` and Eric; `npm test`, lint and the backend file list pass on the swept tree.

### 2. Stand up `musicforge-ops` (done 2026-12-01)

Private repo `nicolovejoy/musicforge-ops`, cloned to `~/src/musicforge-ops`. It holds `STATE.md` (the current-state block that `CLAUDE.md` held), `comms/`, `data/`, `smoke/README.md`, `sweep-names.txt`, and its own issues. In this checkout a git-ignored `CLAUDE.local.md` holds one line, `@~/src/musicforge-ops/STATE.md`, so every session loads the state. `/handoff` rewrites `STATE.md` there and pushes the ops repo. The four moved files are deleted here (`docs/archive.md`, "Moved to the private ops repo").

Any other machine that runs sessions needs the same clone and the same `CLAUDE.local.md`; none does today. Eric is not yet a collaborator on the ops repo.

### 3. Cut over (one sitting, about an hour of Nico's time)

Before: every open PR is merged, closed or noted as carried by hand; no worktrees are open.

1. Rename today's repo to `musicforge-archive`.
2. Create public `nicolovejoy/musicforge`; push the swept tree as one commit; add Eric.
3. Vercel: disconnect the old repo, connect the new one, confirm a production build from `main` and the preview pin.
4. Run CI once on the new repo; run Eric's catalog workflow once.
5. Local: `git remote set-url` is not needed (same name), but the checkout has the old history. Clone fresh to `~/src/musicforge`, keep the old checkout as `~/src/musicforge-archive`.
6. Issues: move the open ones worth keeping with a script that recreates each with its body and a link to the archive original; anything naming a person or a hole goes to ops. Attachments are not copied.
7. Archive the old repo (read-only).
8. Tell prompt-lab (handoff note) and Eric (one short message with the new rule below).

Way back: until step 7 the old repo is whole. Rename it back and reconnect Vercel.

### 4. Standing rules after the move

- No chart files, screenshots of users' charts, or addresses on a public issue. Those go on an ops issue.
- A security gap is filed in ops, never in public.
- Commits use the `users.noreply.github.com` address.
- The README carries one sentence (added 2026-12-01): "© 2026 Nico Lovejoy. All rights reserved in the original MusicForge source code." The licensing decision waits until reuse is wanted.

## Open

- Which of the 92 open issues move (a list for Nico to tick, drawn up in phase 3).
- Cloud sessions clone only the public repo and will not see `STATE.md`. Either they are given both repos or their briefs carry the state.

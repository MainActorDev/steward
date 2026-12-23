feat(console): tool approvals in the Console web — Approvals inbox and drawer, decisions, History, run notes, System long-polls, webhook events; release 0.4.0 (phase 6, stage 6.3)

Stage 6.3 of `plans/20261222T101016Z-butler-console-v1-phase-6-plan.md`, §13b. The web half of Console 0.4.0, on top of the server half (stage 6.2). This PR sets both Console packages and the default image to **0.4.0**; the SDK stays at 0.12.0 (stage 6.1). Built 1:1 from the owner-picked sketch **A1** (list + right drawer, with extra E1, the nav waiting count; `sketches/console/`, shots `a6-a1-*`).

## What it does

An app on SDK 0.12.0 with `consoleExporter({ …, approvals: { tools } })` holds a call to a listed tool until a person answers in the Console. This PR adds the screens for that person.

- **Nav:** "Approvals" under Control, with the waiting count as a badge. The count is the inbox answer's `total` (no new route) and is hidden at 0.
- **Inbox** (`/p/<project>/approvals`, which the webhook's `inboxUrl` opens): waiting calls, soonest expiry first. Each row shows the time left on the **server's clock** (the answer's `now`), how long it has waited, the run, and the arguments' size or "N redacted" / "cut at 64 KiB". Past the 500-row list cap the heading reads "500 of N". "App not waiting" marks a call whose app stopped checking. The list has loading, error ("Couldn't load approvals" with Retry), empty, member and 503 "database busy" states. It refetches on the live `approvals` event.
- **Drawer:** the arguments **verbatim as text**, never parsed (invalid JSON renders), with `[REDACTED:…]` markers highlighted. Admins get Approve, Deny and Edit arguments; members get none.
- **Decisions:**
  - **Approve** asks once more in a confirm dialog that opens on **Cancel**, so Enter never approves by accident (owner ruling D34).
  - **Deny** takes an optional reason (≤ 500 characters, with a counter).
  - **Edit arguments** opens a JSON-object editor. It is off, with the reason shown, when the arguments were redacted or cut. The client refuses text that is not JSON, not an object or over 64 KiB; the server's `APPROVAL_EDIT_SECRET` and `APPROVAL_INVALID` show on the field, and focus returns to the field.
  - Every race the sketch draws ends in a notice: already decided by someone else (named, with when), expired while the dialog was open (a 409, or the countdown reaching 0:00), cancelled because the run stopped, decided on an "app not waiting" row.
  - A double click sends one request.
- **History** (30 days, newest first, "Load more"): Approved / Edited / Denied / Expired / Cancelled. "Approved, too late" and "Edited, too late" come from the row's `outcome`. A decision made while the app was not waiting reads "the app was not waiting; nothing ran". The decider shows by name, with the full label in `title`. Notes stay on one line, with the full text in `title`.
- **Runs:**
  - While a run waits on a gated call, its page, peek and tool span show "Waiting for approval: <tool>" with the time left and "Open in Approvals". The note replaces "Still running".
  - After the decision they show the decision ("Denied by Ana Lima: “reason”", "Approved by …, too late: not run", "The app was not waiting, so <tool> did not run.") and a History link.
- **System:** a Long-polls tile, plus an "Approval long-polls" section listing open polls per project against the per-project cap, with a warning naming `STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT` for a project at its cap.
- **Webhook settings:**
  - Events: "Budget alerts" and "Approval requests". A webhook created on 0.3.0 loads with Approval requests off.
  - An events-only save sends `{ events }`, so it never rotates or shows the secret. Save is off with neither ticked.
  - The delivery log labels an `approval.requested` message "Approval". The audit log reads `approval_decided` as "Decided a tool call".
- **Server additions the screens needed:**
  - The 409 `APPROVAL_ALREADY_DECIDED` body carries `decidedAt` (D14).
  - The trace's `approval` gains `decidedBy`, `expiresAt` and `decidedAppGone` (D23, D26).
  - **`decided_app_gone`** is recorded at the decision by D11's rule on the database clock. Migration 0007 was edited in place because it is unreleased; the 0.3.0 → 0007 upgrade test is green.
  - The read schemas are now required: `longPolls`, webhook `events`, and the approvals answers.
- **Release:** versions 0.4.0 (server, web, `compose.yml`, `.env.example`, the version tests). The CHANGELOG has one `[0.4.0] — Steward Console 0.4.0: tool approvals` section, folding in the 6.2 server half. `docs/console.md` gains its web half: Approvals, decisions, History labels, the badge, Runs, the System tile and section, and webhook events. The install and image-tag lines are at 0.4.0.

## How it was verified

- **Unit (web):** 26 files, 270 tests, covering every state the sketch draws. The race, focus and callout cases were written red first.
- **e2e on the built app served by the Console** (`approvals.spec.ts`, Chromium, its own project):
  - The journeys in plan §18, 1–11, against a real server, with calls created through `/v1/approvals` as the SDK does. Journey 5's second decider is the logins-off Console on the same database. Journey 6 uses a 6 s expiry; journey 9 ages the polls by SQL; journey 11 reads the queued delivery.
  - History order is checked against SQL. The History overlap is **measured in the browser** at 1600/1280/760/375 (painted text per row, no wrap).
  - axe runs on the drawer, the dialogs, the inbox with History, and the member view.
  - Members get **403** on a decision. Every test asserts 0 CSP violations.
- **G4** on the 29 new screens: axe, contrast and no page overflow at 1280/375 × both themes, all green (one fix: the empty state's inline link is underlined).
- **Vision:** 41 full-height sketch/built pairs in `research/20261222-console-phase6-premises/build-6.3/vision/` (`e2e/approvals-vision.spec.ts`, `VISION=1`; `compare.py` builds side-by-side sheets). My own pass on every pair found three defects:
  - the deny counter broke across lines;
  - after an edit error, focus stayed on the button;
  - a waiting run showed "Still running" above the approval note.

  Each was fixed with a test. The owner checked four pairs.
- **G5:** 14 new darwin baselines for the approvals screens, stable on back-to-back runs; the three System baselines re-minted for the new section. **CI's first run will skip these G5 shots on Linux, with the captures attached, until their Linux baselines come from that run's artifact** (the Linux `system-1280-*` and `system-b-410` baselines were removed so CI re-captures them).
- **Deliberate breaks:** `build-6.3/run-breaks-all.py` (resumable; it merges the chunk lists and restores and hash-checks each file after each mutation). **37/37 red**:
  - §13b's ten named breaks;
  - each chunk's rules: the confirm, reason, browser clock, SSE, double click, race, too-late from `state`, events save, note wrap, the trace field, the D26 flag, the `Date` clock, name split, edit focus, waiting callout, member buttons and args parsed.

  On the first pass two stayed green and were dealt with:
  - **E-S1:** the trace test had only `decidedAppGone: false` rows. A test with a stored `true` was added; the break is now red.
  - **E-W4:** an equivalent mutant. It was replaced by the pre-fix code, which is red.

## Gates

| Gate | Result |
|---|---|
| Root `CI=true npx pnpm@10.34.10 check` (Node 24.12) | tsc clean; 73 files, 644 passed, 6 skipped |
| Console server on PostgreSQL 17 (Node 24.24; `STEWARD_TEST_PG` and `STEWARD_TEST_PG_LOG` set; both commands of its `test` script) | `tsc` clean; 92 files, 900 passed; then `content-scheduler` 4 passed |
| Console web (Node 24.20) | `vue-tsc` (both configs) clean; 26 files, 270 passed; `vite build` clean; G1 0 hits |
| e2e, one complete run of the whole suite (all projects, CI config) | 1197 passed, 0 failed, 55 skipped (16.4 min) |
| Local paths in lines added since `origin/main` | none |

## Deviations

All are in the plan's implementation record and in `build-6.3/PROGRESS.md` (D1–D37). The notable ones:

- **D24:** the waiting note counts down on the inbox answer's `now`. Without an inbox answer it uses the offset from the `Date` header (the trace answer has no `now`), then the browser clock.
- **D26:** "the app was not waiting; nothing ran" is backed by a flag recorded at the decision (owner reversal: build it).
- **D32:** deciders show by name, with the full label on hover (owner ruling).
- **D34:** dialogs open on Cancel, not on the sketch's primary button. The owner ruled this: Enter must not approve (WAI-ARIA guidance for actions with effects), and the 4.x/5.x confirms stay as they are. The outline on Cancel in the 375 shot is the ghost button's focus ring.
- **D35:** the deny hint quotes the full actor label, because that is what the model reads.
- **D36:** differences that come from the sketch's own sample data:
  - sizes it typed by hand;
  - its invented JSON error message;
  - its timeline axis of 18.4 s against its own 47 min duration; the build runs the open span to now, as since 3.3.

## Upgrade and rollback

0.3.0 → 0.4.0 runs migration `0007` after the automatic pre-migration dump. Approvals stay off until an app on SDK 0.12.0 lists `approvals.tools`. Existing webhooks keep only budget alerts. Rolling back needs the `pre-migration.0006-0007.*` dump (`docs/console.md` "From 0.3.0 to 0.4.0").

## After merge

Tag `console-v0.4.0` on the merge commit once `console-image` is green on `main` (`docs/console.md` "Releasing"), then the SDK `v0.12.0` (plan §13b Done-when 9). Commit the Linux G5 baselines from CI's first run after review.

# GitLab merge request tabs: Conversation, Changes, Pipeline

**Goal:** In the popup of a GitLab merge request, show the diff and the pipeline (stages, jobs, a job's log) next to the existing discussion, read-only, like the merge request page on GitLab.

**Design:** artifact "Herdr Inbox: GitLab, diff and pipeline in the popup" (approved by the user; the user picked the wide layout for the diff). One change from it: an overlay's size is fixed when it opens, so a merge request popup opens wide (80% of the window, 85% high) for all three tabs; Conversation and Pipeline keep a readable column inside it.

**Tech:** plain ES modules, no dependencies, `node --test`. Only `main.js` and the view modules import `herdr`.

## Global constraints

- Read-only. No retry, cancel, approve or merge. The only thing that writes stays the Lark reply box.
- Nothing is stored. Diffs, logs and pipelines live in the popup copy's memory only (`shared.json` is world-readable). Errors show only the message.
- English only in the UI.
- Only for an item whose `ref.kind === "merge_requests"`. Issues keep the single screen.
- Limits: 30 files, 2000 rows kept per file with 300 shown (+300 per "Show more"), a job log keeps its last 12 lines (each cut at 300 characters).
- Nothing is fetched for a tab until it is opened. The conversation is fetched as today and also yields the MR's `head_pipeline` status for the Conversation tab's one-line pipeline status (no extra call).
- Style: match the existing code (JSDoc, no needless abstraction, comments say why).

## Files

- Create `mod/mr.js`: pure functions plus three fetchers on top of `glabJson`.
- Modify `mod/gitlab.js`: export `glabJson`; add `glabText`; give a discussion line `at` for a diff comment.
- Create `mod/mrview.js`: tab bar, Changes view, Pipeline view (gpui-kit elements).
- Modify `mod/ui.js`: `previewView` shows the tab bar and the tab's body when `ctx.mr` is set.
- Modify `mod/main.js`: popup size for a merge request, tab state, lazy loading, pipeline refresh, `ctx.mr` and its actions.
- Tests: `test/mr.test.js` (new), additions to `test/gitlab.test.js`. Docs: `docs/popup.md`, `docs/configuration.md` not needed.

## Review changes (Opus review, 2026-12-18) folded in below

Verified live against this GitLab: `/diffs` returns `too_large`, `collapsed`, `generated_file`, `a_mode`, `b_mode`, `new_file`, `renamed_file`, `deleted_file`; the MR object carries `head_pipeline`; `jobs` has `stage`, `status`, `duration`, `allow_failure`, `web_url`.

## Task 1: `mod/mr.js` pure part

```js
/** @typedef {{t:"h"|"c"|"a"|"d", o:number|null, n:number|null, text:string}} Row */
parseDiff(diff: string, maxRows = 2000): {rows: Row[], adds: number, dels: number, cut: number}
statusKind(status: string, allowFailure = false): "ok"|"warn"|"fail"|"run"|"wait"|"manual"|"skip"
groupStages(jobs: any[], bridges: any[] = []): {name: string, jobs: Job[]}[]
tailLog(text: string, n = 12): string[]
logTone(line: string): "err"|"ok"|"dim"|"plain"
fmtDuration(seconds: number|null): string
findRow(files: File[], at: {path, line, side, sha}|null, headSha: string|null): {path: string, index: number} | {reason: "outdated"|"missing"|"file"}
refreshWanted(ci: {pipeline: {status}|null}|null, tab: string, sinceMs: number): boolean
autoOpen(stages: Stage[], seen: Set<number>): number|null
```

Tests first:

- `parseDiff` reads each hunk by the counts of its `@@ -a[,b] +c[,d] @@` header (a missing count is 1). Inside a hunk `" "`-led and empty lines are context while old/new lines remain; `+` is `a` (new number only), `-` is `d` (old number only); `\ No newline at end of file` is dropped. Lines before the first `@@` and anything past the counts are ignored. Trailing newline gives no extra row; an empty line in the middle is a context row with both numbers; CRLF; empty input; `+++`/`---` inside a hunk body are content; `maxRows` cuts and reports `cut`; adds and dels count the whole diff including the cut part; row text cut at 400 characters; a diff that is only a mode change (empty string) gives no rows and `+0 −0`.
- `statusKind`: success → ok; failed + allowFailure → warn; failed → fail; running, canceling → run; pending, created, waiting_for_resource, preparing, scheduled → wait; manual → manual; skipped, canceled → skip; unknown → wait.
- `groupStages`: stages ordered by the lowest id of ANY attempt in the stage; only the newest attempt (highest id) per job name is shown; a retried-only stage keeps its place (the case that breaks "lowest shown id"); bridges (trigger jobs) appear as jobs with `bridge: true`, status from `downstream_pipeline.status` when present, no log; `webUrl` only when http(s).
- `tailLog`: strips ANSI (`\u001b[…m`, `\u001b[0K`); a `\r` rewrite keeps the last segment; trailing blank lines dropped; drops the FIRST line when `cutStart` is true (the chunk may start mid-line); keeps the last `n`; each line cut at 300 chars; empty input gives `[]`.
- `logTone`: `$ ` prefix → dim; err pattern `/\b(error|failed|fatal)\b|✖|✗/i` → err; ok pattern `/✔|✓|succeeded|passed/i` → ok; dim wins over err, err wins over ok; else plain.
- `fmtDuration`: 41 → "41 s", 41.4 → "41 s", 59.6 → "1m 00s", 65 → "1m 05s", 3700 → "1h 01m", null/NaN/negative → "—".
- `findRow`: `at.line === null` → `file` (file-level comment, jump opens the file only); `at.sha` differs from `headSha` (both known) → `outdated`; path not among files or the row absent (cut, or a context outside the hunks) → `missing`; side `new` matches `n`, side `old` matches `o`; returns the row index in the file's rows.
- `refreshWanted`: true only for tab `ci`, pipeline status running/pending/created/waiting_for_resource/preparing/scheduled, and `sinceMs` under 30 minutes; false otherwise.
- `autoOpen`: the id of the first failed job that is not allowed to fail and not in `seen`, else null.

## Task 2: fetchers and `glabText`

```js
// gitlab.js
export function glabJson(...)   // now exported, unchanged
export async function glabText(exec, config, path, maxBytes = 262144): Promise<{text: string, cutStart: boolean} | {error: string}>
// mr.js
fetchChanges(exec, config, ref): Promise<{files: File[], more: boolean} | {error: string}>
// File = {path, oldPath, kind: "M"|"A"|"D"|"R", mode: boolean, adds, dels, state: "ok"|"large"|"generated", rows: Row[], cut: number}
fetchPipeline(exec, config, ref): Promise<{pipeline: Pipeline|null, stages: Stage[], webUrl: string|null} | {error: string}>
// Pipeline = {id, status, ref, sha7, duration, webUrl, at}
fetchTrace(exec, config, ref, projectId, jobId): Promise<{lines: string[]} | {error: string}>
```

- `glabText` runs `bash -o pipefail -c 'glab api "$1" "${@:2}" | tail -c <maxBytes>' _ <path> [--hostname host]` (the command name `bash`, not an absolute path, so it still goes through the login shell, which has the GitLab token). `cutStart` is true when the output is exactly `maxBytes` long. A non-zero exit gives `{error: stderr || "glab exited with code N"}`; a throwing exec gives `{error: "glab could not be run: …"}`; empty stdout with exit 0 gives `{text: ""}` (shown as "No log yet").
- Calls: `projects/P/merge_requests/I/diffs?per_page=31`; `projects/P/merge_requests/I` (for `head_pipeline`: `id`, `project_id`, `status`, `web_url`; and `web_url`); then `projects/PP/pipelines/ID`, `projects/PP/pipelines/ID/jobs?per_page=100&include_retried=true` (`--paginate`) and `projects/PP/pipelines/ID/bridges?per_page=100` in parallel (`PP` = `head_pipeline.project_id`, so a fork MR works); `projects/PP/jobs/J/trace` through `glabText`. No `head_pipeline` → `{pipeline: null, stages: []}`.
- Every id taken from a response (pipeline id, project id, job id) must be a positive integer before it goes into a path; otherwise the fetch stops with an error and runs nothing further.
- A diff file is `large` when `too_large` or `collapsed` is set or (`diff === ""`, not a rename, not new/deleted, modes equal); `generated` when `generated_file`; `mode` is true when `a_mode !== b_mode`. 31 files give 30 and `more: true`. A "not JSON" result for the diffs call becomes "The diff is too large to load here. Open it on GitLab."; a 404 becomes "This GitLab does not offer merge request diffs (it needs 15.7 or later).".
- Tests with a fake exec: kinds and states from flags; 30/31 files; the exact `api` paths and `--hostname`; the `bash -o pipefail … tail -c` command; fork case (`project_id` differs); failing, throwing and non-JSON exec; non-integer id in a response → no further calls; invalid `ref`/ids refused before any call; bridges shown; retried job case.

## Task 3: discussion additions in `fetchDiscussion`

`fetchDiscussion` additionally returns `mr: {webUrl, headSha, pipeline: {status, webUrl}|null}` from the MR object it already reads, and gives a TOP-LEVEL comment (depth 0) that has a `position` the key `at: {path, line|null, side: "new"|"old", sha}` (`new_path`/`new_line`, else `old_path`/`old_line`; `sha` = `position.head_sha`). Replies carry no `at`. Tests: a diff note has `at`, a reply has none, a note without position has no `at` key, `mr` present, existing tests unchanged.

## Task 4: view and wiring (verified live)

- `openPreview`: width 0.8 / height 0.85 for a merge request. `docs/popup.md` size sentence updated.
- State in `main.js` (`setupPreview`): `tab`, `changes`, `ci`, `traces`, `openFiles`, `fileLimit`, `openJobs`, `seenFailed`, `pendingJump`, `ciInFlight`, `ciSince`, and ONE `ScrollHandle` per tab (created in setup, nothing carried between tabs). `scrollToEnd` and `scroll_to_item(hl)` only run on the chat tab.
- The pipeline status line sits OUTSIDE the scrolling container (child indexes used by `scroll_to_item` must not shift).
- Pipeline refresh: `cx.timer.every(10_000)`; a tick does nothing unless `refreshWanted`; it skips while a fetch is in flight; on error keeps the old data and shows "refresh failed"; the returned task is cancelled when the pipeline settles and in `close()`. Auto-open uses `autoOpen` (first failed job only, once per id). A log is fetched only for jobs that are not created/manual/skipped/scheduled/bridge; an open log of a running job is refetched with each refresh.
- Changes: summary, "Expand all" (opens at most the first 10 files) / "Collapse all", file rows, two number columns, colours, hunk rows, comments under their row (only diff comments within the 19-comment window), "large"/"generated" notice with an Open button using the MR `webUrl` + `/diffs` (fallback: the item's URL without its `#…`), a "mode changed" note, "Show N more rows".
- Conversation: a diff comment shows a chip `↳ file:line`; `findRow` decides: a row → click switches to Changes, loads it if needed, opens the file, raises the limit to `ceil((index+1)/300)*300`, marks the row (no scrolling to it); `outdated`/`missing` → the chip shows "(outdated)" / "(not in the shown diff)" and does nothing; `file` → opens the file.
- Pipeline: header, stages, jobs (icon, name, "allowed to fail" for warn, word, duration), log tail, "Full log on GitLab" (http(s) only).
- Also fix: `mod/ui.js` footer says `dtk` (Indonesian) → `s`; `docs/popup.md` has one "N balasan" left → "N replies".

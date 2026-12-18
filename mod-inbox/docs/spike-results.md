# Spike results (Task 0) — 2026-12-16

Environment: user's running herdr-app, shipped `main` layout, `herdr-app check` passes for the spike mod.

| # | Question | Result |
|---|---|---|
| 1 | Does `mod.json` `{"place":"left"}` dock a new mod into the shipped `main` layout without a clone? | **Not observed.** Installed into `~/.config/herdr-app/mods/spike/` while the app was running; after ~40 s no panel in a screenshot and no `spike.*` key in `shared.json` (the mod never started). Inconclusive for "docks on next app start": restarting the user's app was not done (outside this worktree, needs consent). |
| 2 | Does the timer keep ticking while hidden / stop when not visible? | **Partly.** Opened via `mod.open` (overlay): `cx.timer.every(5000)` ticked ~7 times in 40 s, `window()?.visible === true`. Hidden-block ticking could not be tested (no docked block). |
| 3 | Do panel and `shared` survive a restart? | **Not tested** (needs an app restart). |
| 4 | Do two copies tick together? | **Not tested.** |
| 5 | Does `cx.timer.every` wait for the previous callback? | **No.** With a 12 s async callback on a 5 s period, `maxInflight` reached 3. An in-flight guard is required (the plan already has it). |
| extra | What happens to a mod's timer after its overlay is closed? | **The instance stops.** After closing the overlay, no tick reappeared in 20 s. A mod that is not in a layout block (or a kept window) cannot poll in the background. |

Gate: (1) failed/inconclusive → stop and ask the owner (fallbacks: restart-and-see, clone layout `main`, or kept overlay window).

## Follow-up after owner restarted herdr-app (same day)

Owner reinstalled spike, restarted herdr-app, and reported: **the panel did not appear.** So `place: "left"` does not dock into the shipped `main` layout, neither on hot-install nor on app start. Likely reason (from the mod guide): docking goes "into the shown layout", and shipped layouts are read-only/rewritten on start, so a layout of the owner's own is needed. Check (1) = FAIL. Checks 3 and 4 remain untested (no docked panel).

## Resolution: personal layout `main-inbox` (owner chose option A)

`herdr-app do layout.clone '{"name":"main","as":"main-inbox"}'` created `~/.config/herdr-app/layouts/main-inbox.json` and switched the window to it. Its `sidebar-lists` column holds the `spaces` and `agents` blocks. Adding a third block `{"id":"<name>","type":"block","content":{"mod":"<name>"},"size":{"px":N}}` to `sidebar-lists.children` (file edit, applied live) made the spike mod start inside the sidebar, under Agents.

| # | Result in `main-inbox` |
|---|---|
| 1 | **PASS.** Block docked live; mod ran; `herdr-app status` errors empty. |
| 2 | **PASS.** `layout.hide {"id":"spike"}`: tick count kept rising (6 -> 12 in 30 s). Timers run while the block is hidden. |
| 3 | Not tested: layout is a file and `setShared` persists; accepted. |
| 4 | Not tested (single window); the polling lock in Task 5 stays as a guard. |
| 5 | As above: callbacks overlap (`maxInflight` 3). |

Spike block and mod folder were removed afterwards; `main-inbox.json` is back to the plain clone. The owner stays on layout `main-inbox`.

## Task 10: Lark approval — deferred

`lark-cli approval tasks query --topic 1 --as user` is the right command (topic 1 = pending approvals), but it
fails for the current login with `missing_scope: approval:task:read`. Adding the scope needs an interactive
`lark-cli auth login --scope "approval:task:read"`, which only the account owner can do. Without a real response
there is no honest fixture, so no `larkApprovalSource` was written. `sources.lark.approval` is accepted by the config
parser but has no effect yet. To finish: log in with that scope, run the query once, and build the source in the
style of `larkDmSource` (snapshot mode, key `lark-approval`, items `lk:ap:<task_id>`).

// Rendering of a merge request's tabs. Everything draws from the plain `mr` model that MrTabs.view() builds; no state here.
import { div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { small, spinner, loadingBlock } from "./ui.js";
import { clock } from "./format.js";
import { codeWidth } from "./mr.js";

const GREEN = "#4cc38a";
const RED = "#ef6b6b";
const AMBER = "#e5c07b";
const ADD_BG = "#4cc38a21";
const DEL_BG = "#ef6b6b24";
const HUNK_BG = "#1d2236";
const MONO = "Menlo";

const GLYPH = { ok: "✓", warn: "!", fail: "✕", wait: "○", manual: "▶", skip: "⊘" };
const statusColor = (t, kind) => ({ ok: GREEN, warn: AMBER, fail: RED, run: t.accent }[kind] ?? t.muted);

/** A status as a small mark: a spinner while running, a glyph otherwise. */
const statusIcon = (t, kind) => (kind === "run"
  ? spinner(t)
  : div().w(14).flex_none().text_size(13).text_color(statusColor(t, kind)).child(GLYPH[kind] ?? "○"));

const countPill = (t, n) => div().px(6).h(16).flex().items_center().rounded(8).bg(t.border).text_size(10).text_color(t.muted).child(String(n));

/** Conversation | Changes | Pipeline. */
export function tabBar(t, mr) {
  const tab = (key, label, extra) => {
    const on = mr.tab === key;
    return h_flex().id("mr-tab-" + key).h(32).px(12).gap(6).items_center().cursor_pointer().flex_none()
      .text_size(13).text_color(on ? t.foreground : t.muted)
      .when(on, (el) => el.border_b(2).border_color(t.accent))
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { mr.setTab(key, cx); cx.notify(); })
      .child(div().child(label))
      .when(Boolean(extra), (el) => el.child(extra));
  };
  return h_flex().flex_none().border_b(1).border_color(t.border)
    .child(tab("chat", "Conversation", mr.commentCount > 0 ? countPill(t, mr.commentCount) : null))
    .child(tab("changes", "Changes", mr.fileCount != null ? countPill(t, mr.fileCount) : null))
    .child(tab("ci", "Pipeline", mr.dot ? div().size(8).rounded(4).bg(statusColor(t, mr.dot)) : null));
}

/** The one line about the pipeline above the conversation; pressing it opens the Pipeline tab. */
export function statusLine(t, mr) {
  return h_flex().id("mr-strip").flex_none().h(30).px(10).gap(8).items_center().rounded(8).bg(t.surface).border(1).border_color(t.border)
    .cursor_pointer().hover((s) => s.bg(t.hover)).text_size(12)
    .on_click((_e, cx) => { mr.setTab("ci", cx); cx.notify(); })
    .child(statusIcon(t, mr.strip.kind))
    .child(div().flex_1().child(mr.strip.text))
    .child(div().text_size(11).text_color(t.accent).child("View"));
}

/** Under a diff comment of the conversation: the file and line it is on; pressing it shows that row in Changes. */
export function diffChip(t, l, i, mr) {
  const c = mr.chip(l);
  if (!c) return null;
  const note = c.state === "outdated" ? " (outdated)" : c.state === "missing" ? " (not in the shown diff)" : "";
  const live = c.state === "ok";
  return h_flex().id("mr-chip-" + i).h(20).px(6).items_center().rounded(5).text_size(11).font_family(MONO)
    .text_color(live ? t.accent : t.muted)
    .when(live, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { mr.jump(l, cx); cx.notify(); }))
    .child("↳ " + c.label + note);
}

const errorBlock = (t, text, url, mr) => v_flex().gap(8).items_start()
  .child(div().text_size(12).text_color(t.blocked).child(text))
  .when(Boolean(url), (el) => el.child(small(t, "mr-gl-open", "Open on GitLab", () => mr.openUrl(url))));

/** The Changes or the Pipeline tab. */
export function mrBody(t, mr) {
  return mr.tab === "changes" ? changesBody(t, mr) : ciBody(t, mr);
}

// ---- Changes: the files on the left, one file's diff on the right (the "wide popup" board of the design) ----

// The kind badge of a file row: [background, ink].
const kindBadge = (t, kind) => ({ M: ["#2a2f4a", "#9db0ff"], A: ["#1f3a2e", GREEN], D: ["#3d2326", RED], R: ["#3d3523", AMBER] }[kind] ?? [t.hover, t.muted]);

function fileRow(t, f, i, mr) {
  const [kbg, kfg] = kindBadge(t, f.kind);
  return h_flex().id("mr-f-" + i).px(12).py(8).gap(8).items_center().rounded(7).cursor_pointer().flex_none()
    .when(f.selected, (el) => el.bg(t.selected ?? t.hover)).hover((s) => s.bg(t.hover)).text_size(12.5)
    .on_click((_e, cx) => { mr.selectFile(f.path); cx.notify(); })
    .child(div().size(18).flex_none().rounded(5).flex().items_center().justify_center().bg(kbg).font_family(MONO).text_size(11).text_color(kfg).child(f.kind))
    .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(12).text_color(t.foreground).child(f.base))
    .child(div().flex_none().text_size(11).font_family(MONO).text_color(GREEN).child("+" + f.adds))
    .child(div().flex_none().text_size(11).font_family(MONO).text_color(RED).child("−" + f.dels));
}

const numCell = (t, n) => div().w(44).flex_none().pr(8).flex().justify_end().text_color(t.muted).child(n == null ? "" : String(n));

// `wide` is the least width a row takes (the two number columns, the sign and the longest line): a row past the pane scrolls sideways.
function diffRow(t, row, i, marked, wide) {
  const bg = row.t === "a" ? ADD_BG : row.t === "d" ? DEL_BG : row.t === "h" ? HUNK_BG : null;
  const sign = row.t === "a" ? "+" : row.t === "d" ? "−" : "";
  return h_flex().id("mr-r-" + i).w_full().min_w(wide).items_start().font_family(MONO).text_size(12).line_height("20px")
    .when(Boolean(bg), (el) => el.bg(bg))
    .when(marked, (el) => el.border_l(3).border_color(AMBER))
    .child(numCell(t, row.o)).child(numCell(t, row.n))
    .child(div().w(20).flex_none().text_center().text_color(row.t === "a" ? GREEN : RED).child(sign))
    .child(div().flex_1().min_w(0).whitespace_nowrap().text_color(row.t === "h" ? "#9db0ff" : t.foreground).child(row.text));
}

// An inline comment sits under its row, in line with the code (past the two number columns).
function commentBlock(t, l, key, mr) {
  return v_flex().ml(116).mr(16).mt(4).mb(8).max_w(520).px(10).py(8).gap(2).rounded(9).bg(t.raised).border(1).border_color(t.border)
    .child(div().text_size(11.5).text_color(t.muted).child((l.who || "—") + " · " + clock(l.time)))
    .child(TextView.markdown("mr-cm-" + key, l.md ?? "").selectable(true).raw_html(false).text_size(12.5).text_color(t.foreground)
      .on_link_click((url, cx) => { mr.openUrl(url); cx.notify(); }));
}

function changesBody(t, mr) {
  const c = mr.changes;
  const panel = () => v_flex().flex_1().min_h(0).rounded(10).border(1).border_color(t.border).overflow_hidden();
  if (!c || c.state === "loading") return panel().p(12).child(loadingBlock(t, "Loading the changes from GitLab…"));
  if (c.state === "error") return panel().p(12).child(errorBlock(t, "Could not load: " + c.error, c.diffsUrl, mr));
  const cur = c.current;
  const left = v_flex().w(290).flex_none().min_h(0).border_r(1).border_color(t.border).px(8).py(10).gap(2)
    .child(h_flex().gap(4).px(10).pb(8).text_size(12).text_color(t.foreground)
      .child(div().child(`${c.summary.files} ${c.summary.files === 1 ? "file" : "files"} ·`))
      .child(div().text_color(GREEN).child("+" + c.summary.adds))
      .child(div().text_color(RED).child("−" + c.summary.dels)))
    .child(v_flex().id("mr-files").flex_1().min_h(0).overflow_y_scrollbar().gap(2).children(c.files.map((f, i) => fileRow(t, f, i, mr))))
    .when(c.more, (el) => el.child(div().px(10).pt(6).text_size(11).text_color(t.muted).child("More files on GitLab.")))
    .when(c.more && Boolean(c.diffsUrl), (el) => el.child(h_flex().px(10).pt(4).child(small(t, "mr-more-files", "Open on GitLab", () => mr.openUrl(c.diffsUrl)))));
  const wide = cur ? 108 + codeWidth(cur.rows) + 16 : 0; // 44 + 44 + 20 of the gutters, and some air after the longest line
  const right = !cur
    ? v_flex().flex_1().min_w(0).items_center().justify_center().text_size(12).text_color(t.muted).child("No files changed.")
    : v_flex().flex_1().min_w(0).min_h(0)
      .child(h_flex().flex_none().px(14).py(9).gap(10).items_center().border_b(1).border_color(t.border).bg(t.chrome ?? t.surface)
        .child(div().flex_none().font_family(MONO).text_size(12).text_color(t.muted).child(cur.dir))
        .child(div().flex_none().font_family(MONO).text_size(12).font_semibold().child(cur.base))
        .when(cur.kind === "R", (el) => el.child(div().flex_none().text_size(11).text_color(AMBER).child("renamed from " + cur.oldPath)))
        .when(Boolean(cur.mode), (el) => el.child(div().flex_none().text_size(11).text_color(AMBER).child("mode changed")))
        .child(div().flex_1())
        .when(cur.commentCount > 0, (el) => el.child(div().flex_none().text_size(11.5).text_color(AMBER).child(cur.commentCount + (cur.commentCount === 1 ? " comment" : " comments")))))
      .child(v_flex().id("mr-diff").flex_1().min_h(0).overflow_scrollbar().track_scroll(mr.scroll).bg(t.background).py(4)
        .when(cur.state === "large", (el) => el.child(v_flex().p(12).gap(8).items_start()
          .child(div().text_size(12).text_color(t.muted).child("This diff is too large to show here."))
          .when(Boolean(c.diffsUrl), (b) => b.child(small(t, "mr-large-open", "Open on GitLab", () => mr.openUrl(c.diffsUrl))))))
        .when(cur.state !== "large" && cur.rows.length === 0, (el) => el.child(div().p(12).text_size(12).text_color(t.muted).child("No text changes in this file (binary, empty or only its mode).")))
        .when(cur.state === "generated" && cur.rows.length > 0, (el) => el.child(div().px(12).py(4).text_size(11).text_color(AMBER).child("Generated file")))
        .children(cur.rows.flatMap((row, i) => [
          diffRow(t, row, i, cur.mark === i, wide),
          ...cur.comments(i).map((l, k) => commentBlock(t, l, i + "-" + k, mr)),
        ]))
        .when(cur.hidden > 0, (el) => el.child(h_flex().p(8).child(small(t, "mr-show-more", `Show ${Math.min(300, cur.hidden)} more rows`, (cx) => mr.showMore(cur.path)))))
        .when(cur.cut > 0, (el) => el.child(div().px(12).py(6).text_size(11).text_color(t.muted).child(`${cur.cut} more rows are not loaded. Open the file on GitLab to see them.`))));
  return panel().child(h_flex().flex_1().min_h(0).items_stretch().child(left).child(right));
}

// ---- Pipeline ----

function logBlock(t, j, i, mr) {
  const log = j.log;
  return v_flex().gap(6).px(10).py(8).rounded(6).bg(t.background ?? t.surface)
    .when(!log || log.state === "loading", (el) => el.child(h_flex().gap(8).items_center().text_size(11).text_color(t.muted).child(spinner(t)).child(div().child("Loading the log…"))))
    .when(Boolean(log) && log.state === "error", (el) => el.child(div().text_size(11).text_color(t.blocked).child("Could not load the log: " + log.error)))
    .when(Boolean(log) && log.state === "ok" && log.lines.length === 0, (el) => el.child(div().text_size(11).text_color(t.muted).child("No log yet.")))
    .when(Boolean(log) && log.state === "ok", (el) => el.child(v_flex().font_family(MONO).text_size(11).line_height("17px")
      .children(log.lines.map((ln) => div().text_color(ln.tone === "err" ? RED : ln.tone === "ok" ? GREEN : ln.tone === "dim" ? t.muted : t.foreground).child(ln.text)))))
    .child(h_flex().gap(8).items_center().text_size(11).text_color(t.muted)
      .child(div().flex_1().child(log && log.state === "ok" ? "Last lines · read live, not stored" : ""))
      .when(Boolean(j.webUrl), (el) => el.child(small(t, "mr-job-full-" + i, "Full log on GitLab", () => mr.openUrl(j.webUrl)))));
}

function jobRow(t, j, i, mr) {
  const row = h_flex().id("mr-j-" + i).h(30).px(10).gap(8).items_center().rounded(8).bg(t.surface).text_size(12)
    .when(j.logged, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { mr.toggleJob(j, cx); cx.notify(); }))
    .child(statusIcon(t, j.kind))
    .child(div().flex_1().min_w(0).truncate().font_family(MONO).child(j.name))
    .when(j.bridge, (el) => el.child(div().flex_none().text_size(11).text_color(t.muted).child("triggers a pipeline")))
    .when(j.allow && j.kind !== "warn", (el) => el.child(div().flex_none().text_size(11).text_color(AMBER).child("allowed to fail")))
    .child(div().flex_none().text_color(statusColor(t, j.kind)).child(j.word))
    .child(div().w(56).flex_none().text_size(11).font_family(MONO).text_color(t.muted).child(j.durationText))
    .when(j.bridge && Boolean(j.webUrl), (el) => el.child(small(t, "mr-job-open-" + i, "Open", () => mr.openUrl(j.webUrl))));
  return v_flex().gap(4).child(row).when(j.open && !j.bridge, (el) => el.child(logBlock(t, j, i, mr)));
}

function ciBody(t, mr) {
  const ci = mr.ci;
  const box = () => v_flex().id("mr-ci").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(mr.scroll).rounded(8).bg(t.raised).p(12).gap(12);
  if (!ci || ci.state === "loading") return box().child(loadingBlock(t, "Loading the pipeline from GitLab…"));
  if (ci.state === "error") return box().child(errorBlock(t, "Could not load: " + ci.error, null, mr));
  if (!ci.pipeline) return box().items_center().justify_center()
    .child(div().text_size(13).text_color(t.foreground).child("No pipeline for this merge request yet"))
    .child(div().text_size(12).text_color(t.muted).child("One appears after a push to its branch."));
  const p = ci.pipeline;
  let n = 0;
  return box()
    .child(h_flex().gap(12).items_center().p(12).rounded(10).bg(t.surface).border(1).border_color(t.border)
      .child(div().size(26).flex_none().flex().items_center().justify_center().text_size(20).text_color(statusColor(t, p.kind)).child(p.kind === "run" ? "…" : GLYPH[p.kind] ?? "○"))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().text_size(14).font_semibold().child(`Pipeline #${p.id} ${p.word}`))
        .child(div().text_size(11).font_family(MONO).text_color(t.muted).child([p.ref, p.sha7, p.durationText].filter((x) => x && x !== "—").join(" · "))))
      .when(Boolean(p.webUrl), (el) => el.child(small(t, "mr-pipe-open", "Open on GitLab", () => mr.openUrl(p.webUrl)))))
    .when(Boolean(ci.refreshError), (el) => el.child(div().text_size(11).text_color(AMBER).child("Refresh failed: " + ci.refreshError)))
    .children(ci.stages.map((s) => v_flex().gap(6)
      .child(div().text_size(11).text_color(t.muted).child(s.name.toUpperCase()))
      .children(s.jobs.map((j) => jobRow(t, j, n++, mr)))));
}

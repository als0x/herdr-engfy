// Rendering only. Everything here draws from a plain `ctx` built by main.js; no state lives in this file.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Input, TextView, Popover } from "gpui-base";
import { cleanText, cleanTitle, linkHtml, splitFences } from "./text.js";
import { kindLabel, ago, clock, splitWho, splitAuthor } from "./format.js";
import { fitBox } from "./img.js";
import { footerButtons } from "./menu.js";
import { tabBar, statusLine, diffChip, mrBody } from "./mrview.js";

const CHIPS = [
  { key: "all", label: "All" },
  { key: "gitlab", label: "GitLab" },
  { key: "lark", label: "Lark" },
  { key: "needs", label: "Needs me" },
];

// A label with a fixed line box so the text sits at the exact centre of its pill, whatever the font's metrics.
const centered = (label) => div().text_size(11).line_height("14px").child(label);

// The orange of Claude: the button that hands something to an agent.
const CLAUDE_ORANGE = "#d97757";
const CLAUDE_ORANGE_HOVER = "#e08a6c";

/** @param {"orange"=} tint orange: the colour of the button that assigns to an agent (instead of the accent or the plain look) */
export function button(t, id, label, primary, onClick, tint) {
  const orange = tint === "orange";
  let from = null; // the button's place, for a popup that opens beside it (onClick gets it as its second argument)
  return h_flex().id(id).h(26).px(10).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
    .border(1)
    .border_color(orange ? CLAUDE_ORANGE : primary ? t.accent : t.border)
    .bg(orange ? CLAUDE_ORANGE : primary ? t.accent : t.surface)
    .text_color(orange ? "#ffffff" : primary ? t.accent_foreground : t.foreground)
    .hover((s) => s.bg(orange ? CLAUDE_ORANGE_HOVER : primary ? t.accent : t.hover))
    .when(orange, (el) => el.font_semibold())
    .on_mouse_move((e) => { from = e.bounds ?? from; })
    .on_mouse_down("left", (e) => { from = e.bounds ?? from; })
    .on_click((_e, cx) => { onClick(cx, from); cx.notify(); })
    .child(centered(label));
}

function chips(t, ctx) {
  return h_flex().gap(6).px(8).pb(8).children(CHIPS.map((c) => {
    const on = ctx.filter === c.key;
    return h_flex().id("chip-" + c.key).h(24).px(10).items_center().justify_center().rounded(12).cursor_pointer()
      .border(1).border_color(on ? t.accent : t.border)
      .bg(on ? t.accent : t.surface)
      .text_color(on ? t.accent_foreground : t.foreground)
      .on_click((_e, cx) => { ctx.actions.setFilter(c.key, cx); cx.notify(); })
      .child(centered(c.label));
  }));
}

function row(t, it, ctx) {
  const meta = [cleanText(it.meta, 60), it.count > 1 ? it.count + " messages" : null].filter(Boolean).join(" · ");
  const person = splitWho(it); // a Lark sender: bold, in the colour of their avatar, in the header line
  const author = splitAuthor(it); // a GitLab author, at the end of the meta line
  const body = cleanTitle(person ? person.text : it.title, person ? 110 : 90);
  const textColor = it.read ? t.muted : t.foreground;
  return h_flex().id("row-" + it.id).gap(6).px(8).py(10).border_b(1).border_color(t.border).cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => { ctx.actions.preview(it.id); cx.notify(); })
    .child(div().mt(5).size(7).rounded(4).flex_none().when(!it.read, (el) => el.bg(t.accent)))
    .child(
      v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().gap(6).text_size(11)
          .child(person
            ? div().flex_none().max_w("55%").truncate().font_semibold().text_color(avatarColor(person.who)).child(person.who)
            : div().font_semibold().text_color(t.accent).child(it.source === "gitlab" ? "GitLab" : "Lark"))
          .child(div().flex_1().truncate().text_color(t.muted).child(kindLabel(it.kind)))
          .child(div().flex_none().text_color(t.muted).child(ago(it.time, ctx.now))))
        .child(div().text_size(13).text_color(textColor).child(body))
        .when(Boolean(meta) && !author, (el) => el.child(div().text_size(11).text_color(t.muted).truncate().child(meta)))
        .when(Boolean(author), (el) => el.child(h_flex().gap(4).text_size(11).text_color(t.muted)
          .child(div().flex_1().min_w(0).truncate().child(cleanText(author.where, 50)))
          .child(div().flex_none().font_semibold().text_color(avatarColor(author.author)).child(cleanText(author.author, 24))))),
    );
}

function footer(t, ctx) {
  const f = ctx.footer;
  const synced = f.lastSync ? "synced " + ago(f.lastSync, ctx.now) : "not synced yet";
  const notes = [
    ...f.warnings.map((w) => cleanText(w, 80)),
    ...Object.entries(f.errors).map(([k, v]) => k + ": " + cleanText(v, 80)),
  ];
  return v_flex().flex_none().px(8).py(7).gap(2).border_t(1).border_color(t.border).text_size(11).text_color(t.muted)
    .child(h_flex().justify_between().child(div().child(synced)).child(div().child("polling " + f.intervalSeconds + " s")))
    .children(notes.map((n) => div().truncate().text_color(t.blocked).child(n)));
}

const unreadBadge = (t, n) => h_flex().min_w(18).h(18).px(5).flex_none().items_center().justify_center().rounded(9).bg(t.accent)
  .text_size(11).font_semibold().text_color(t.accent_foreground).child(String(n));

// The fold button: » folds the right-hand column to a rail, « opens it again.
const foldButton = (t, label, onClick) =>
  h_flex().id("inbox-fold").size(22).flex_none().items_center().justify_center().rounded(5).cursor_pointer()
    .text_size(14).text_color(t.muted).hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => { onClick(); cx.notify(); }).child(label);

/** The search box, under the filter chips and above the list, outside what scrolls, so it stays in view. */
function searchBox(t, ctx) {
  const sr = ctx.search;
  return div().px(8).py(8).border_t(1).border_color(t.border).child(
    h_flex().h(28).pl(8).pr(4).items_center().gap(4).rounded(6).border(1).border_color(t.border).bg(t.raised)
      .child(Input.new(sr.input).flex_1().min_w(0).h_full().text_size(12).text_color(t.foreground))
      .when(sr.active, (el) => el.child(
        div().id("search-clear").size(20).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
          .text_size(12).text_color(t.muted).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { ctx.actions.clearSearch(); cx.notify(); }).child("✕"))),
  );
}

// One source's unread count on the rail: its name small above the number.
const railSource = (t, label, n) =>
  v_flex().items_center().gap(1)
    .child(div().text_size(9).text_color(t.muted).child(label))
    .child(div().text_size(12).font_semibold().text_color(t.foreground).child(String(n)));

/**
 * The folded column. All of it opens the inbox again. It shows what is worth a look: a badge in the accent colour with the
 * count that needs me, or a quiet one with the total when nothing does, then the unread count of each source that has any.
 */
export function railView(ctx) {
  const t = ctx.theme;
  const r = ctx.rail;
  const urgent = r.needs > 0;
  return v_flex().id("inbox-rail").size_full().min_h(0).items_center().gap(10).pt(10).cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => { ctx.actions.toggleDock(); cx.notify(); })
    .child(div().size(22).flex().items_center().justify_center().text_size(14).text_color(t.muted).child("«"))
    .when(r.total > 0, (el) => el.child(
      h_flex().min_w(22).h(22).px(6).items_center().justify_center().rounded(11)
        .bg(urgent ? t.accent : t.surface).border(1).border_color(urgent ? t.accent : t.border)
        .text_size(11).font_semibold().text_color(urgent ? t.accent_foreground : t.muted)
        .child(String(urgent ? r.needs : r.total)),
    ))
    .when(r.gitlab > 0, (el) => el.child(railSource(t, "GitLab", r.gitlab)))
    .when(r.lark > 0, (el) => el.child(railSource(t, "Lark", r.lark)));
}

// One merge request of the Services Focus list: its title, then !iid, the author and how long ago it was updated.
function focusRow(t, r, f) {
  const where = f.showService ? f.labelOf(r.project) : "";
  const meta = [where, "!" + r.ref.iid, cleanText(r.author, 30), ago(r.time, f.now)].filter(Boolean).join(" · ");
  return v_flex().id("fm-" + r.id).gap(3).px(8).py(8).border_b(1).border_color(t.border).cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => { f.open(r); cx.notify(); })
    .child(h_flex().gap(6).items_start()
      .when(r.draft, (el) => el.child(div().flex_none().mt(2).px(5).rounded(4).border(1).border_color(t.border).text_size(10).text_color(t.muted).child("Draft")))
      .child(div().flex_1().min_w(0).text_size(13).text_color(t.foreground).child(cleanTitle(r.title, 90))))
    .child(h_flex().gap(6).text_size(11).text_color(t.muted)
      .child(div().flex_1().min_w(0).truncate().child(meta))
      .when(r.conflict, (el) => el.child(div().flex_none().text_color(t.blocked).child("Conflict"))));
}

/** The bar between the two halves: drag it up or down. A thin line, thicker where the pointer is. */
function splitBar(t, f) {
  return h_flex().id("focus-split").h(8).w_full().flex_none().items_center().cursor_row_resize().hover((s) => s.bg(t.hover))
    .on_mouse_down("left", (e, cx) => { f.startDrag(e.position.y); cx.notify(); })
    .child(div().h(1).w_full().bg(t.border));
}

/** The lower half of the GitLab tab: the open merge requests of the services in `gitlab_services_focus`, behind a dropdown. */
function focusView(t, ctx) {
  const f = ctx.focus;
  const current = f.selected === "all" ? "All" : f.services.find((s) => s.path === f.selected)?.label ?? "All";
  const trigger = h_flex().id("focus-dd").h(28).px(8).items_center().justify_between().gap(6).rounded(6).border(1).border_color(t.border).bg(t.raised)
    .cursor_pointer().text_size(12).text_color(t.foreground).hover((s) => s.bg(t.hover))
    .child(div().flex_1().min_w(0).truncate().child(current))
    .child(div().flex_none().text_color(t.muted).child("\u25be"));
  const entries = [{ path: "all", label: "All" }, ...f.services];
  const body = v_flex().id("focus-dd-body").w(240).p(5).gap(1).rounded(10).border(1).border_color(t.border).bg(t.popover ?? t.raised)
    .children(entries.map((e, i) =>
      h_flex().id("focus-opt-" + i).h(30).px(10).items_center().rounded(6).cursor_pointer().text_size(13)
        .text_color(e.path === f.selected ? t.accent : t.foreground).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { f.select(e.path); f.setOpen(false); cx.notify(); })
        .child(div().truncate().child(e.label))));
  const labelOf = (path) => f.services.find((s) => s.path === path)?.label ?? path;
  const rowCtx = { now: ctx.now, open: f.openMr, showService: f.selected === "all" && f.services.length > 1, labelOf };
  return v_flex().min_h(0)
    .when(f.height != null, (el) => el.h(f.height).flex_none())
    .when(f.height == null, (el) => el.flex_1())
    .child(div().px(8).pt(6).pb(6).text_size(11).font_semibold().text_color(t.foreground).child("Services Focus"))
    .child(div().px(8).pb(6).h(34).flex_none().child(
      Popover.new("focus-pop").open(f.open).on_open_change((open, cx) => { f.setOpen(open); cx.notify(); })
        .trigger(trigger).content(body)))
    .child(
      v_flex().id("focus-list").flex_1().min_h(0).overflow_y_scrollbar().border_t(1).border_color(t.border)
        .children(f.rows.map((r) => focusRow(t, r, rowCtx)))
        .when(f.loading && f.rows.length === 0, (el) => el.child(h_flex().gap(8).p(12).items_center().text_size(12).text_color(t.muted).child(spinner(t)).child(div().child("Loading merge requests\u2026"))))
        .when(!f.loading && f.rows.length === 0 && f.errors.length === 0, (el) => el.child(div().p(12).text_size(12).text_color(t.muted).child("No open merge requests")))
        .children(f.errors.map((e) => div().px(12).py(6).text_size(11).text_color(t.blocked).child(labelOf(e.path) + ": " + cleanText(e.error, 100)))),
    );
}

/** @param {any} ctx see main.js for its shape */
export function inboxView(ctx) {
  const t = ctx.theme;
  const top = v_flex().flex_1().min_h(0)
    .child(
      h_flex().items_center().gap(8).px(8).pt(10).pb(6)
        .child(div().text_size(11).font_semibold().text_color(t.foreground).child("EngFy"))
        .when(ctx.unread > 0, (el) => el.child(unreadBadge(t, ctx.unread)))
        .when(ctx.dock.docked, (el) => el.child(div().flex_1()).child(foldButton(t, "\u00bb", ctx.actions.toggleDock))),
    )
    .child(chips(t, ctx))
    .child(searchBox(t, ctx))
    .child(
      v_flex().id("inbox-list").flex_1().min_h(0).overflow_y_scrollbar().border_t(1).border_color(t.border)
        .children(ctx.items.map((it) => row(t, it, ctx)))
        .when(ctx.items.length === 0, (el) => el.child(div().p(16).text_size(12).text_color(t.muted).child(ctx.search.active ? "Nothing matches" : "Nothing here"))),
    );
  const f = ctx.focus;
  return v_flex().id("inbox-root").size_full().min_h(0)
    .on_size_change((size, cx) => { if (ctx.actions.setColumnHeight(size.height)) cx.notify(); })
    .on_window_mouse_move((e, cx) => { if (f && f.drag(e.position.y, e.pressed_button === "left")) cx.notify(); })
    .on_window_mouse_up("left", (_e, cx) => { if (f && f.endDrag()) cx.notify(); })
    .child(top)
    .when(Boolean(f), (el) => el.child(splitBar(t, f)).child(focusView(t, ctx)))
    .child(footer(t, ctx));
}

const AVATARS = ["#e06c75", "#d19a66", "#98c379", "#56b6c2", "#61afef", "#c678dd"];
const avatarColor = (who) => {
  let h = 0;
  for (const ch of String(who)) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return AVATARS[h % AVATARS.length];
};

export const small = (t, id, label, onClick) =>
  h_flex().id(id).h(22).px(8).flex_none().items_center().rounded(5).cursor_pointer().border(1).border_color(t.accent)
    .text_size(11).text_color(t.accent).hover((s) => s.bg(t.hover)).on_click((_e, cx) => { onClick(cx); cx.notify(); }).child(label);

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
/** A turning braille spinner, drawn natively (no render per frame). */
export const spinner = (t) => div().w(14).flex_none().text_color(t.accent).frames(SPIN, 80);

const sendingMark = (t) => h_flex().gap(4).items_center().text_color(t.dim).child(spinner(t)).child(div().child("sending…"));

/** While a conversation loads: a spinner with what is being loaded, and three message-shaped placeholders that pulse. */
export function loadingBlock(t, label) {
  const bar = (w) => div().h(10).w(w).rounded(5).bg(t.border);
  const ghost = (widths) => h_flex().gap(8).items_start()
    .child(div().size(28).flex_none().rounded(14).bg(t.border))
    .child(v_flex().gap(6).pt(2).children(widths.map(bar)));
  return v_flex().gap(14)
    .child(h_flex().gap(8).items_center().text_size(12).text_color(t.muted).child(spinner(t)).child(div().child(label)))
    .child(v_flex().gap(14).loop("opacity", { from: 0.3, to: 0.85, period: 1000 })
      .child(ghost([260, 180])).child(ghost([200])).child(ghost([300, 220])));
}

/** Text with its line breaks: one row per line, an empty line keeps its height. */
/** A ``` code block: monospace, one row per line, on a darker patch so it stands out from the bubble. */
const codeBlock = (t, text) => v_flex().px(8).py(6).rounded(6).bg(t.border).text_size(12).font_family("Menlo").text_color(t.foreground)
  .children(text.split("\n").map((s) => div().min_h(16).child(s)));

/** A message's text as blocks: prose (links clickable) and ``` code blocks, in the order they were written. */
function textParts(t, text, i, ctx) {
  return splitFences(text).map((seg, k) => {
    if (seg.code) return codeBlock(t, seg.text);
    const html = linkHtml(seg.text);
    return html
      ? TextView.html(`tx-${i}-${k}`, html).selectable(true).text_size(13).text_color(t.foreground)
        .on_link_click((url, cx) => { ctx.actions.openLink(url); cx.notify(); })
      : paragraphs(seg.text);
  });
}

const paragraphs = (text) => v_flex().text_size(13).children(String(text).split("\n").map((s) => div().min_h(18).child(s)));

/** A bot card: a coloured edge, its title, its markdown body. */
function cardBlock(t, l, i, a) {
  return v_flex().gap(4).pl(9).border_l(3).border_color(t.accent)
    .when(Boolean(l.card.title), (el) => el.child(div().text_size(12).font_semibold().text_color(t.accent).child(l.card.title)))
    .when(Boolean(l.card.md), (el) => el.child(
      TextView.markdown("card-" + i, l.card.md).selectable(true).raw_html(false).text_size(12).text_color(t.foreground)
        .on_link_click((url, cx) => { a.openLink(url); cx.notify(); })));
}

/** A picture: a "Show" box first, the download only happens on that click. */
function pictureBlock(t, l, key, n, ctx) {
  const st = ctx.images?.[l.id + ":" + key];
  const id = "img-" + l.id + "-" + n;
  if (st?.state === "ok") {
    const box = fitBox(st.width, st.height, 240);
    return v_flex().gap(3)
      .child(div().id("img-open-" + id).cursor_pointer().on_click((_e, cx) => ctx.actions.openImage(st.path, cx))
        // A box of the picture's own proportions, filled by it: a picture with only a maximum size was painted at its own
        // size, over the messages below it, because the layout did not know how tall it would be.
        .child(div().w(box.w).h(box.h).flex_none().overflow_hidden().rounded(6)
          .child(image(st.path).size_full())))
      .child(div().text_size(10).text_color(t.muted).child("click to enlarge"));
  }
  return h_flex().gap(10).items_center().min_w(220).px(10).py(8).rounded(8).border(1).border_color(t.border)
    .child(v_flex().gap(2).flex_1()
      .child(div().text_size(12).font_semibold().child("Picture"))
      .when(st?.state === "loading", (el) => el.child(div().text_size(11).text_color(t.muted).child("Downloading…")))
      .when(st?.state === "error", (el) => el.child(div().text_size(11).text_color(t.blocked).child(cleanText(st.error, 90)))))
    .when(st?.state !== "loading", (el) => el.child(small(t, id, st?.state === "error" ? "Try again" : "Show", (cx) => ctx.actions.showImage(l.id, key, cx))));
}

const fileLabel = (f) => [f.kind, f.name, f.duration].filter(Boolean).join(" · ");

const HIGHLIGHT = "#e5c07b";

/** The time of a message. */
function stamp(t, l) {
  return div().child(clock(l.time));
}

function linesNote(it, thread) {
  if (it.source === "gitlab") return `Discussion · ${it.lines.filter((l) => !l.root).length} comments · loaded from GitLab when the popup opened, not stored`;
  const n = it.lines.length;
  const tail = "loaded from Lark when the popup opened, not stored";
  if (thread) return `Thread · ${n} messages · ${tail}`;
  return (it.kind === "group" ? "Not a thread · " : "") + `Last ${n} messages · ${tail}`;
}

/**
 * The menu of one message: an icon at the top right of its bubble that opens a popover of entries (the two replies, and
 * the entry that opens the `item_menu` mod). `ctx.actions.menuFor(line)` gives {entries, open, setOpen, pick}, or null
 * when the message has no menu (nothing to offer, or still sending). An element can be used once: every message builds
 * its own. The popover closes itself on a press outside it and on Escape; main.js only keeps which one is open.
 */
function menuIcon(t, l, i, ctx, color) {
  const m = ctx.actions.menuFor?.(l);
  if (!m || m.entries.length === 0) return null;
  let from = null; // the icon's place: the other mod's popup opens beside it
  const trigger = h_flex().id("mnu-" + i).size(22).items_center().justify_center().rounded(5).cursor_pointer()
    .text_color(color).hover((s) => s.bg(t.hover))
    .on_mouse_move((e) => { from = e.bounds ?? from; }) // the press may be taken by the popover: the pointer has been here before it
    .on_mouse_down("left", (e) => { from = e.bounds ?? from; })
    .child(div().text_size(14).line_height("14px").child("\u22ef"));
  const body = v_flex().id("mnu-body-" + i).w(212).p(5).gap(1).rounded(10).border(1).border_color(t.border).bg(t.popover ?? t.raised)
    .children(m.entries.flatMap((e, n) => [
      ...(e.id === "external" && n > 0 ? [div().h(1).my(4).mx(4).bg(t.border)] : []),
      h_flex().id(`mnu-${i}-${e.id}`).h(32).px(10).gap(8).items_center().rounded(6).cursor_pointer().text_size(13)
        .text_color(t.foreground).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { m.pick(e.id, from, cx); cx.notify(); })
        .child(e.label),
    ]));
  return div().absolute().top(4).right(4).child(
    Popover.new("pop-" + i).open(m.open).on_open_change((open, cx) => { m.setOpen(open, cx); cx.notify(); })
      .trigger(trigger).content(body));
}

/**
 * One message. In a chat: others on the left with an avatar, mine on the right in the accent colour. In a thread
 * (ctx.thread) everything is on the left: the first message on top, then a "N replies" rule, then the replies indented
 * behind a rail. The message that made the item gets a ring.
 */
function chatLine(t, l, i, ctx) {
  const thread = Boolean(ctx.thread);
  const own = Boolean(l.own) && !thread;
  const reply = thread && i > 0;
  const mine = Boolean(l.own);
  // A message with a web address shows it clickable. My own message is on the accent colour, where a link would not
  // show, so with a link it gets the plain bubble with an accent outline instead.
  const linked = l.text ? linkHtml(l.text) : null;
  const solid = mine && !linked;
  const icon = menuIcon(t, l, i, ctx, solid ? t.accent_foreground : t.muted);
  const bubble = v_flex().gap(6).px(10).py(7).rounded(10)
    .bg(solid ? t.accent : t.surface)
    .text_color(solid ? t.accent_foreground : t.foreground)
    .when(mine && Boolean(linked), (el) => el.border(1).border_color(t.accent))
    .when(Boolean(l.hl), (el) => el.border(2).border_color(HIGHLIGHT))
    .when(Boolean(l.text), (el) => el.children(textParts(t, l.text, i, ctx)))
    .when(Boolean(l.md), (el) => el.child(
      TextView.markdown("md-" + i, l.md).selectable(true).raw_html(false).text_size(13).text_color(mine ? t.accent_foreground : t.foreground)
        .on_link_click((url, cx) => { ctx.actions.openLink(url); cx.notify(); })))
    .when(Boolean(l.card), (el) => el.child(cardBlock(t, l, i, ctx.actions)))
    .children((l.images ?? []).map((key, n) => pictureBlock(t, l, key, n, ctx)))
    .when(Boolean(l.file), (el) => el.child(div().text_size(12).child(fileLabel(l.file) + " · use Open to see it")))
    .when(Boolean(icon), (el) => el.relative().pr(32).child(icon));
  // The message a reply goes to now (the latest one that is not mine, or the one chosen from its menu).
  const aimed = Boolean(ctx.reply?.targetId) && l.id === ctx.reply.targetId && !l.sending;
  const aim = () => div().text_color(t.accent).child("↩ reply target");
  const meta = h_flex().gap(6).text_size(11).text_color(t.muted)
    .child(l.who || "—").child(stamp(t, l))
    .when(aimed, (el) => el.child(aim()))
    .when(Boolean(l.sending), (el) => el.child(sendingMark(t)))
    .when(Boolean(l.hl), (el) => el.child(div().text_color(HIGHLIGHT).child(ctx.item.source === "gitlab" ? "● triggered this item" : "● the message that triggered this item")));
  if (own) {
    return h_flex().id("ln-" + i).w_full().justify_end()
      .child(v_flex().gap(3).items_end().max_w("80%")
        .child(h_flex().gap(6).text_size(11).text_color(t.muted).child(stamp(t, l)).when(aimed, (el) => el.child(aim())).when(Boolean(l.sending), (el) => el.child(sendingMark(t))))
        .child(bubble));
  }
  const row = h_flex().gap(8).items_start()
    .when(reply, (el) => el.ml(14).pl(12).border_l(2).border_color(t.border))
    .when(reply && l.depth === 1, (el) => el.ml(40)) // a reply to a comment: one level further in
    .child(div().size(28).flex_none().rounded(14).bg(avatarColor(l.who)).flex().items_center().justify_center()
      .text_size(11).font_semibold().text_color("#ffffff").child(String(l.who || "?").slice(0, 1).toUpperCase()))
    .child(v_flex().gap(3).max_w("80%").child(meta).child(bubble)
      .when(Boolean(l.at && ctx.mr), (el) => el.child(diffChip(t, l, i, ctx.mr))));
  return v_flex().id("ln-" + i).gap(8)
    .when(thread && i === 1, (el) => el.child(h_flex().gap(8).items_center().text_size(11).text_color(t.muted)
      .child(div().child((ctx.item.lines.length - 1) + (ctx.item.source === "gitlab" ? " comments" : " replies")))
      .child(div().flex_1().h(1).bg(t.border))))
    .child(row);
}

/** The reply box: an input with an enter icon as its suffix, plus what the send is doing. `r` comes from main.js. */
/** The names that match what is typed after an "@": one row per person (the highlighted one is chosen by Enter or Tab). */
function mentionList(t, m, pick) {
  return v_flex().id("pv-mentions").gap(1).p(3).rounded(6).border(1).border_color(t.border).bg(t.raised)
    .children(m.items.map((p, i) => h_flex().id("pv-m-" + i).h(26).px(8).items_center().gap(8).rounded(4).cursor_pointer()
      .bg(i === m.index ? t.accent : t.raised)
      .text_color(i === m.index ? t.accent_foreground : t.foreground)
      .hover((s) => s.bg(i === m.index ? t.accent : t.hover))
      .on_click((_e, cx) => { pick(p, cx); cx.notify(); })
      .child(div().size(16).flex_none().rounded(8).bg(avatarColor(p.name)).flex().items_center().justify_center()
        .text_size(9).font_semibold().text_color("#ffffff").child(centered(p.name.slice(0, 1).toUpperCase())))
      .child(div().flex_1().min_w(0).truncate().text_size(12).child(p.name))))
    .when(m.items.length === 0, (el) => el.child(div().px(8).py(5).text_size(11).text_color(t.muted).child(m.hint ?? "")));
}

/** Files waiting to be sent with the next message, each with a button to take it out again. */
function attachmentRow(t, r) {
  return h_flex().gap(6).flex_wrap()
    .children(r.attachments.map((a, i) => h_flex().id("pv-att-" + i).h(24).pl(8).pr(4).gap(6).items_center().rounded(5).border(1).border_color(t.border).bg(t.surface)
      .child(div().text_size(11).child(a.kind === "image" ? "🖼" : "📎"))
      .child(div().max_w(220).truncate().text_size(11).text_color(t.foreground).child(a.name))
      .child(div().id("pv-att-x-" + i).size(16).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
        .text_size(11).text_color(t.muted).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { r.detach(i); cx.notify(); })
        .child(centered("✕")))));
}

function composer(t, r) {
  const status = r.status;
  const color = status?.kind === "error" ? t.blocked : status?.kind === "sent" ? t.done : t.muted;
  return v_flex().gap(5).flex_none()
    .track_focus(r.keyFocus)
    .on_key_down((e, cx) => r.onKey(e, cx))
    .child(h_flex().gap(6).items_center()
      .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).truncate().child((r.to?.startsWith("Record:") ? "Commenting on " : "Replying to ") + r.to))
      .when(r.explicit, (el) => el.child(div().id("pv-to-x").size(18).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
        .text_size(11).text_color(t.muted).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { r.clearTarget(); cx.notify(); })
        .child(centered("✕")))))
    .when(Boolean(r.mention), (el) => el.child(mentionList(t, r.mention, r.pick)))
    .when(r.attachments.length > 0, (el) => el.child(attachmentRow(t, r)))
    .child(h_flex().h(32).pl(4).pr(4).items_center().gap(4).rounded(6).border(1).border_color(t.border).bg(t.raised)
      .when(r.canAttach && r.canPick, (el) => el.child(
        div().id("pv-attach").size(26).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
          .text_size(14).text_color(t.muted).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { r.attach(cx); cx.notify(); })
          .child(centered("📎"))))
      .child(Input.new(r.input).flex_1().min_w(0).h_full().pl(6).text_size(12).text_color(t.foreground))
      .child(div().id("pv-send").size(26).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
        .text_color(r.hasText && status?.kind !== "sending" ? t.accent : t.dim)
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { r.submit(cx); cx.notify(); })
        .child(svg("mods/inbox/enter.svg").size(15))))
    .when(r.canThread, (el) => el.child(
      h_flex().id("pv-thread").gap(7).items_center().cursor_pointer().self_start()
        .on_click((_e, cx) => { r.toggleThread(); cx.notify(); })
        .child(div().size(14).flex_none().rounded(3).border(1).border_color(r.inThread ? t.accent : t.dim)
          .bg(r.inThread ? t.accent : t.raised).flex().items_center().justify_center()
          .text_size(10).line_height("12px").font_semibold().text_color(t.accent_foreground).child(r.inThread ? "✓" : ""))
        .child(div().text_size(11).text_color(t.foreground).child("Reply in thread"))
        .child(div().text_size(11).text_color(t.muted).child(r.inThread ? "(the reply goes into the thread)" : "(a plain reply)"))))
    .when(Boolean(r.note), (el) => el.child(div().text_size(11).text_color(t.muted).child(r.note)))
    .when(Boolean(status), (el) => el.child(div().text_size(11).text_color(color).child(
      status.kind === "sending" ? "Sending…" : status.text)));
}

/**
 * The popup shown when an item is clicked. `ctx.item` is null when the item no longer exists; `ctx.reply` is null
 * when the item cannot be replied to.
 */
export function previewView(ctx) {
  const t = ctx.theme;
  const it = ctx.item;
  const a = ctx.actions;
  if (!it) {
    return v_flex().size_full().p(18).gap(12).justify_center().items_center()
      .child(div().text_size(13).text_color(t.muted).child("This item is gone."))
      .child(button(t, "pv-close", "Close", false, () => a.close()));
  }
  const hasLines = Boolean(it.lines?.length);
  return v_flex().size_full().p(18).gap(12)
    // Files dropped anywhere on the popup become attachments of the reply.
    .when(Boolean(ctx.reply?.canAttach), (el) => el.on_drop((e, cx) => ctx.reply.drop(e.paths, cx)))
    .child(h_flex().gap(8).items_center().text_size(11)
      .child(div().font_semibold().text_color(t.accent).child(it.source === "gitlab" ? "GitLab" : "Lark"))
      .child(div().flex_1().truncate().text_color(t.muted).child(kindLabel(it.kind)))
      .child(div().flex_none().text_color(t.muted).child(clock(it.time) + " · " + ago(it.time, ctx.now))))
    .child(div().text_size(15).font_semibold().text_color(t.foreground).child(cleanTitle(it.title, 300)))
    .when(Boolean(it.meta), (el) => el.child(div().text_size(12).text_color(t.muted).child(cleanText(it.meta, 120))))
    .when(Boolean(ctx.mr), (el) => el.child(tabBar(t, ctx.mr)))
    .when(Boolean(ctx.mr) && ctx.mr.tab === "chat" && Boolean(ctx.mr.strip), (el) => el.child(statusLine(t, ctx.mr))) // outside the scrolling body: scroll_to_item counts its children
    .when(Boolean(ctx.mr) && ctx.mr.tab !== "chat", (el) => el.child(mrBody(t, ctx.mr)))
    .when(!ctx.mr || ctx.mr.tab === "chat", (el) => el.child(
      v_flex().id("preview-body").flex_1().min_h(0).overflow_y_scrollbar().when(Boolean(ctx.scroll), (el) => el.track_scroll(ctx.scroll)).rounded(8).bg(t.raised).p(12).gap(10)
        .when(Boolean(ctx.loading), (el) => el.child(loadingBlock(t, it.source === "gitlab" ? "Loading comments from GitLab…" : "Loading the conversation from Lark…")))
        .when(Boolean(ctx.loadError), (el) => el.child(div().text_size(11).text_color(t.blocked).child("Could not load: " + cleanText(ctx.loadError, 160) + ". No copy is stored; Open shows the source.")))
        .when(hasLines, (el) => el.children(it.lines.map((l, i) => chatLine(t, l, i, ctx))))
        .when(hasLines, (el) => el.child(div().text_size(11).text_color(t.muted).child(linesNote(it, ctx.thread))))
        .when(!hasLines && !ctx.loading && !ctx.loadError, (el) =>
          el.child(div().text_size(12).text_color(t.muted).child(it.source === "lark" ? "No messages in this conversation yet. Open shows the chat." : "No further text. Use Open to see it in the source."))),
    ))
    .when(Boolean(ctx.reply), (el) => el.child(composer(t, ctx.reply)))
    .child(h_flex().gap(6).justify_end().flex_none()
      .children(footerButtons(it, { space: Boolean(ctx.space), assign: Boolean(ctx.assignLabel) }).map((id) => ({
        assign: () => button(t, "pv-assign", ctx.assignLabel, false, (_cx, from) => a.assign(from), "orange"),
        open: () => button(t, "pv-open", "Open", true, () => a.open(it.id)),
        space: () => button(t, "pv-go", "Go to space", false, () => a.goSpace(ctx.space)),
        done: () => button(t, "pv-done", "Done", false, () => a.done(it.id)),
        snooze: () => button(t, "pv-snooze", "Snooze 1h", false, () => a.snooze(it.id)),
        close: () => button(t, "pv-close", "Close", false, () => a.close()),
      })[id]())));
}

/** A picture shown as large as the dialog allows. Clicking it, or Close, dismisses the dialog (Esc does too). */
export function imageView(ctx) {
  const t = ctx.theme;
  return v_flex().size_full().p(14).gap(10)
    .child(div().id("img-big").flex_1().min_h(0).flex().items_center().justify_center().cursor_pointer()
      .on_click((_e, cx) => { ctx.close(); cx.notify(); })
      .child(image(ctx.path).max_w("100%").max_h("100%").rounded(6)))
    .child(h_flex().justify_end().flex_none().child(button(t, "img-close", "Close", false, () => ctx.close())));
}

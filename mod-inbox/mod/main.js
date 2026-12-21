// Inbox: GitLab + Lark notifications in a side column. This file is the only one that talks to herdr;
// everything else (config, store, poll, sources, formatting) is pure and unit-tested.
import { View } from "gpui-kit";
import { InputState, ScrollHandle } from "gpui-base";
import {
  exec, theme, window, notify, setBadge, shared, setShared, run, nextCommand,
  appHome, readTextFile, spaces, checking, props, openOverlay, closeOverlay, settings, layout,
} from "herdr";
import { readdir, unlink } from "fs/promises";
import { parseConfig } from "./config.js";
import { emptyState, loadState, markRead, markAllRead, markDone, snooze, selectItems, unreadCount, relevel } from "./store.js";
import { cycleStuck, runCycle, applyResults } from "./poll.js";
import { tryAcquire } from "./lock.js";
import { wrapExec, withDirectLark } from "./shell.js";
import { gitlabSource, fetchDiscussion, fetchServiceMrs } from "./gitlab.js";
import { downloadImage, sweepImages } from "./img.js";
import { fetchSelfId, larkDmSource, larkGroupSource, fetchHistory } from "./lark.js";
import { replyMode, replyTarget, replyLabel, defaultInThread, sendReply } from "./reply.js";
import { mentionQuery, filterMembers, toChatText, toCommentElements } from "./mention.js";
import { memberMode, fetchMembers, searchPeople } from "./members.js";
import { addAttachments, parsePicked, withAttachments } from "./attach.js";
import { pendingLine, settle, drop } from "./outbox.js";
import { matchSpace } from "./spaces.js";
import { itemMenuProps, menuAt, messageMenu, aboveAt } from "./menu.js";
import { cleanText, cleanTitle } from "./text.js";
import { kindLabel } from "./format.js";
import { inboxView, railView, previewView, imageView } from "./ui.js";
import { SIDE_ID, findNode, dockState, nextWidth, railCounts } from "./dock.js";
import { parseQuery, matchItem } from "./search.js";
import { FOCUS_ALL, serviceLabels, pickRows, splitHeight, fracFromDrag, cleanFrac, focusVisible } from "./focus.js";
import { MrTabs } from "./mrtabs.js";

const STATE_KEY = "inbox.state";
const LOCK_KEY = "inbox.lock";
const WIDTH_KEY = "inbox.dockWidth";
const TICK_MS = 1000;
const SNOOZE_MS = 3600_000;
// Where the message menu opens, as the part of the overlay spec it adds: under the icon pressed, else the app's default.
// The size (logical px) of the popup of the `item_menu` mod when it opens from the Assign to agent button.
const ASSIGN_POPUP = { width: 440, height: 500 };
const place = (from) => {
  const at = menuAt(from, Number(settings()?.zoom));
  return at ? { at } : {};
};

const getState = () => {
  const s = shared(STATE_KEY);
  return s && typeof s === "object" && s.items ? s : emptyState();
};
const putState = (s) => setShared(STATE_KEY, s);
const STATUS_KEY = "inbox.status";
const FRAC_KEY = "inbox.focusFrac"; // the lower half's share of the column: a layout preference, no message data
const TRACE_KEY = "inbox.trace";
const SCROLL_SETTLE_MS = 800;
const timedStep = async (trace, name, fn) => {
  const t = Date.now();
  try {
    return await fn();
  } finally {
    trace.push([name, Date.now() - t]);
  }
};
const getStatus = () => shared(STATUS_KEY) ?? { warnings: [], errors: {}, intervalSeconds: 45 };

// On macOS the app does not inherit the shell environment (PATH to lark-cli, GITLAB_TOKEN), so go through zsh.
const viaShell = wrapExec(exec, "/bin/zsh");
const viaShellOrExec = (cmd, args, opts) => (window()?.platform === "macos" ? viaShell : exec)(cmd, args, opts);
const direct = withDirectLark(viaShellOrExec, exec); // lark-cli without a login shell per call (about a second each)
const run_ = (cmd, args, opts) => (window()?.platform === "macos" ? direct : exec)(cmd, args, { timeout: 30_000, ...opts });

// Resolved once per app run; a failure is not cached so the next cycle retries.
let selfIdPromise = null;
const getSelfId = () => {
  selfIdPromise ??= fetchSelfId(run_).catch((e) => { selfIdPromise = null; throw e; });
  return selfIdPromise;
};

function openUrl(url) {
  if (!/^https?:\/\//i.test(url)) return; // never hand a non-web scheme to the OS
  const p = window()?.platform;
  if (p === "windows") exec("rundll32", ["url.dll,FileProtocolHandler", url]); // not cmd: it would run "&calc.exe" in a link
  else exec(p === "linux" ? "xdg-open" : "open", [url]);
}

export default class Inbox extends View {
  init(_props, cx) {
    // The same mod also runs as the preview popup (props().preview = item id): it renders one item and never polls.
    const p = props();
    if (p?.image) {
      // A picture shown large: a dialog of its own over the popup. The file belongs to the popup, which deletes it.
      this.imagePath = p.image;
      this.overlayId = p.overlay;
      return;
    }
    if (p?.preview) {
      this.previewId = p.preview;
      this.mrItem = p.mr ?? null; // a merge request from Services Focus: not in the inbox state, so it comes with the props
      this.overlayId = p.overlay;
      this.setupPreview(cx);
      return;
    }
    this.owner = Math.random().toString(36).slice(2); // per copy: module scope is shared by all copies
    sweepImages({ readdir, unlink }, appHome()); // pictures left behind by a popup that never closed cleanly
    run_("lark-cli", ["--version"]).catch(() => {}); // find node and lark-cli now, so the first popup is not the one that waits
    this.filter = "all";
    this.query = "";
    // Services Focus (GitLab tab): in memory only, read while that tab is open.
    this.focusSel = FOCUS_ALL;
    this.focusData = {}; // project path -> {state: "loading"|"ok"|"error", mrs?, error?}
    this.focusServices = [];
    this.focusOpen = false;
    this.focusBusy = false;
    this.focusDirty = true;
    this.focusAt = 0;
    this.gen = 0; // which poll counts: raised when one is given up on
    this.focusFrac = cleanFrac(shared(FRAC_KEY));
    this.colH = 0; // the column's height in px, reported by the layout
    this.dragFrom = null; // {y, frac} while the divider is being dragged
    this.searchInput = InputState.new({ placeholder: "Search · gitlab:service:text · lark:chat:text" });
    this.searchInput.on("change", (_e, cx) => { this.query = this.searchInput.value(); cx.notify(); });
    this.config = parseConfig(null).config;
    this.lastStart = 0;
    this.busy = false;
    this.ticks = 0;
    this.badge = undefined;

    // Every start (app launch or mod reload) re-baselines: the first poll after it is silent (see loadState).
    putState(loadState(shared(STATE_KEY)));
    // The newest copy polls: a reload or restart takes the lock at once (reload does not call close(), so a
    // stale lock would otherwise block polling until it ages out). Older live copies then see it taken and idle.
    setShared(LOCK_KEY, { owner: this.owner, at: Date.now() });

    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const raw = await nextCommand();
        this.command(raw.replace(/^inbox[.:]/, ""));
        cx.notify();
      }
    });
    this.tick(cx);
  }

  command(name) {
    const now = Date.now();
    const first = selectItems(getState(), "all", now).find((i) => !i.read);
    if (name === "markAll") putState(markAllRead(getState()));
    else if (name === "sync") this.lastStart = 0;
    else if (name === "snooze" && first) putState(snooze(getState(), first.id, now + SNOOZE_MS));
    else if (name === "next" && first) this.openPreview(first.id);
    else if (name === "toggle") this.toggleDock();
  }

  previewItem() {
    return this.mrItem ?? getState().items[this.previewId] ?? null;
  }

  openPreview(id) {
    putState(markRead(getState(), id));
    const it = getState().items[id];
    const replyable = Boolean(it && it.source === "lark");
    // A merge request has a diff beside its files and a pipeline: wide, for all its tabs (the size cannot change once open).
    const wide = Boolean(it && it.source === "gitlab" && it.ref?.kind === "merge_requests");
    // Width and height are shares of the window, not pixels.
    // A dialog with a reply box is modal: a stray click beside it must not throw away a draft or hide a send in flight.
    openOverlay({ mod: "inbox", props: { preview: id }, kind: "dialog", width: wide ? 0.8 : 0.55, height: replyable ? 0.82 : wide ? 0.85 : 0.6, ...(replyable ? { modal: true } : {}) });
  }

  /**
   * Popup copy only. Message text is never stored: a Lark conversation is read live from Lark and a GitLab discussion live
   * from GitLab when the popup opens, and lives only in this copy's memory. A message in a thread shows that thread.
   * The reply box appears when the history is known, because only then is the message being replied to.
   */
  setupPreview(cx) {
    const it = this.previewItem();
    this.replyMode = null;
    this.replyReady = false;
    this.outbox = []; // what I sent from this popup, shown after the loaded history
    this.outboxCount = 0;
    this.followEnd = false;
    this.replyStatus = null;
    this.pending = null;
    this.history = null;
    this.keyFocus = cx.focus_handle(); // puts the reply box's wrapper on the keyboard path, for the keys of the name list
    this.attachments = []; // files to send with the next message
    this.mention = null; // {start, query, index} while an @name is being typed
    this.members = null; // {state, list, error}: who can be mentioned (a chat's members, loaded at the first @)
    this.found = { want: "", done: "", list: [], error: null }; // people found for the typed words (Base comments)
    this.images = {};
    this.scroll = ScrollHandle.new(); // the conversation opens at its newest message
    this.scrollToEnd = 0;
    this.scrollAt = 0;
    // The mod a message's menu can open (config.json `item_menu`) and what its entry says. Empty: no such entry.
    this.itemMenu = "";
    this.itemLabel = "";
    this.menuOpen = null; // the id of the message whose menu is open
    this.target = null; // a message chosen from its menu to be replied to: {id, label}; null = the latest one that is not mine
    cx.spawn(async (cx) => {
      const text = await readTextFile(appHome() + "/inbox/config.json").catch(() => null);
      const cfg = parseConfig(text).config;
      this.itemMenu = cfg.item_menu;
      this.itemLabel = cfg.item_menu_label;
      cx.notify();
    });
    if (!it) return;
    if (it.source === "gitlab") {
      if (!it.ref) return;
      if (it.ref.kind === "merge_requests") {
        // Conversation | Changes | Pipeline. Each tab has its own scroll handle; Changes and Pipeline load when first opened.
        this.mrScrolls = [ScrollHandle.new(), ScrollHandle.new()];
        this.mr = new MrTabs({
          run: run_,
          config: async () => parseConfig(await readTextFile(appHome() + "/inbox/config.json").catch(() => null)).config,
          ref: it.ref,
          scrolls: { chat: this.scroll, changes: this.mrScrolls[0], ci: this.mrScrolls[1] },
          openUrl: (u) => { if (/^https?:\/\//.test(u)) openUrl(u); },
          itemUrl: it.url ?? null,
        });
      }
      this.history = { state: "loading" };
      cx.spawn(async (cx) => {
        const t0 = Date.now();
        const trace = [];
        let r;
        try {
          const cfg = parseConfig(await readTextFile(appHome() + "/inbox/config.json").catch(() => null)).config;
          r = await fetchDiscussion(run_, cfg, it.ref, { trace });
        } catch (e) {
          r = { error: String(e?.message ?? e) };
        }
        this.history = r.error ? { state: "error", error: r.error } : { state: "ok", lines: r.lines, thread: true, mr: r.mr ?? null };
        this.armScroll(cx);
        setShared(TRACE_KEY, { at: Date.now(), item: it.id, total: Date.now() - t0, steps: trace });
        cx.notify();
      });
      return;
    }
    if (it.source !== "lark") return;
    this.history = { state: "loading" };
    cx.spawn(async (cx) => {
      const t0 = Date.now();
      const trace = [];
      let r;
      try {
        const selfId = await timedStep(trace, "self", () => getSelfId());
        // One render when the whole conversation is there: showing a thread's replies first and its starting message
        // later made the popup change twice, and the second time moved everything down.
        const cfg = parseConfig(await readTextFile(appHome() + "/inbox/config.json").catch(() => null)).config;
        r = await fetchHistory(run_, it, selfId, { trace, limit: cfg.preview_messages });
      } catch (e) {
        r = { error: String(e?.message ?? e) };
      }
      if (r.error) {
        this.history = { state: "error", error: r.error };
        this.enableReply(it, []);
      } else {
        this.history = { state: "ok", lines: r.lines, thread: Boolean(r.thread) };
        this.armScroll(cx);
        this.enableReply(it, r.lines);
      }
      // Step durations, for finding out why a popup is slow: no text, only names and milliseconds.
      setShared(TRACE_KEY, { at: Date.now(), item: it.id, total: Date.now() - t0, steps: trace });
      cx.notify();
    });
  }

  /** The reply box of the popup copy. Only items that can be replied to get one. */
  enableReply(it, lines) {
    if (this.replyReady) return; // the box is made once: a later (complete) history must not throw away what is typed
    this.replyReady = true;
    const snap = JSON.parse(JSON.stringify({ ...it, lines: lines ?? [] }));
    this.replyMode = replyMode(snap);
    if (!this.replyMode) return;
    // The target is fixed when the history is loaded and shown in the box: the poller keeps rewriting the item, and a
    // reply must not jump to a message (or a Base record) that arrived while it was being typed.
    this.replyItem = snap;
    this.replyTo = replyLabel(this.replyItem);
    this.inThread = defaultInThread(this.replyItem);
    const who = (snap.lines ?? []).filter((l) => !l.own).at(-1)?.who;
    const placeholder = it.kind === "base" ? "Write a comment on this record…" : it.kind === "group" ? "Reply in this group…" : "Reply to " + (who || "the sender") + "…";
    this.input = InputState.new({ placeholder });
    // Enter picks the highlighted name while the list of names is open, otherwise it sends.
    this.input.on("submit", (_e, cx) => {
      const list = this.candidates();
      if (this.mention && list.length) this.pickMention(list[Math.min(this.mention.index, list.length - 1)], cx);
      else this.submitReply(cx);
    });
    this.input.on("change", (_e, cx) => { this.updateMention(cx); cx.notify(); });
  }

  /** A message chosen from its menu becomes the one the reply goes to, in a thread or not; the box takes the keyboard. */
  chooseTarget(line, thread) {
    this.target = { id: line.id, label: replyLabel(this.replyItem, line) };
    this.inThread = thread;
    this.input?.focus();
  }

  /** Who the name being typed can be: the chat's members that match, or the people found for the typed words. */
  candidates() {
    if (!this.mention) return [];
    if (this.replyMode === "comment") return this.found.done === this.mention.query ? this.found.list : [];
    return filterMembers(this.members?.list ?? [], this.mention.query);
  }

  /** What the list of names shows: the people, which one is highlighted, or why there are none. */
  mentionView() {
    const items = this.candidates();
    let hint = null;
    if (this.replyMode === "comment") {
      if (this.mention.query.trim().length < 2) hint = "Type at least 2 letters to search for people";
      else if (this.found.done !== this.mention.query) hint = "Searching…";
      else if (this.found.error) hint = "Search failed: " + cleanText(this.found.error, 80);
      else if (!items.length) hint = "No match";
    } else if (!this.members || this.members.state === "loading") hint = "Loading members…";
    else if (this.members.state === "error") hint = "Could not load members: " + cleanText(this.members.error, 80);
    else if (!items.length) hint = "No match";
    return { items, index: Math.min(this.mention.index, Math.max(0, items.length - 1)), hint: items.length ? null : hint };
  }

  /** Looks at what is typed before the caret: is it an @name? Opens, updates or closes the list of names. */
  updateMention(cx) {
    const c = this.input.content();
    const q = mentionQuery(c.text, this.input.selected_range().end, c.tokens);
    if (!q || this.mentionClosedAt === q.start) {
      if (!q) this.mentionClosedAt = -1;
      this.mention = null;
      return;
    }
    const same = this.mention && this.mention.start === q.start;
    this.mention = { start: q.start, query: q.query, index: same && this.mention.query === q.query ? this.mention.index : 0 };
    if (this.replyMode === "comment") this.search(q.query, cx);
    else this.loadMembers(cx);
  }

  loadMembers(cx) {
    if (this.members || memberMode(this.replyItem) !== "list") return;
    this.members = { state: "loading", list: [] };
    cx.spawn(async (cx) => {
      const selfId = await getSelfId().catch(() => null);
      const r = await fetchMembers(run_, this.replyItem, selfId);
      this.members = r.error ? { state: "error", list: [], error: r.error } : { state: "ok", list: r.members };
      cx.notify();
    });
  }

  /** People matching the typed words; one search at a time, and the newest words win. */
  search(query, cx) {
    if (query.trim().length < 2) { this.found = { want: query, done: query, list: [], error: null }; return; }
    this.found.want = query;
    if (this.searching) return;
    this.searching = true;
    cx.spawn(async (cx) => {
      try {
        const selfId = await getSelfId().catch(() => null);
        while (this.found.done !== this.found.want) {
          const q = this.found.want;
          const r = await searchPeople(run_, q, selfId);
          this.found = { want: this.found.want, done: q, list: r.members ?? [], error: r.error ?? null };
          if (this.found.want === q) break;
        }
      } finally {
        this.searching = false;
        cx.notify();
      }
    });
  }

  /** Puts the chosen person in the box as a chip in place of the "@ri" that was typed. */
  pickMention(m, cx) {
    if (!this.mention) return;
    const caret = this.input.selected_range().end;
    this.input.replace_range_with_token({ start: this.mention.start, end: caret }, { id: m.id, text: "@" + m.name });
    this.input.replace(" "); // the caret is right after the chip: the next word starts after a space
    this.mention = null;
    this.mentionClosedAt = -1;
    this.input.focus();
    cx.notify();
  }

  /** Arrow keys, Tab and Escape while the list of names is open. */
  onMentionKey(e, cx) {
    if (!this.mention) return;
    const list = this.candidates();
    const k = e.keystroke;
    if (k === "escape") { this.mentionClosedAt = this.mention.start; this.mention = null; cx.stop_propagation(); cx.notify(); return; }
    if (!list.length) return;
    if (k === "down" || k === "up") {
      this.mention.index = (this.mention.index + (k === "down" ? 1 : list.length - 1)) % list.length;
      cx.stop_propagation(); cx.notify();
    } else if (k === "tab") {
      this.pickMention(list[Math.min(this.mention.index, list.length - 1)], cx);
      cx.stop_propagation();
    }
  }

  /** The file dialog of macOS (there is no picker in the mod API); the files come back one path per line. */
  pickFiles(cx) {
    const script = ["tell me to activate", 'set fs to choose file with prompt "Choose attachments" with multiple selections allowed',
      'set out to ""', "repeat with f in fs", "set out to out & POSIX path of f & linefeed", "end repeat", "return out"];
    cx.spawn(async (cx) => {
      const r = await run_("/usr/bin/osascript", script.flatMap((l) => ["-e", l]), { timeout: 600_000 }).catch(() => null);
      if (r?.code === 0) this.addFiles(parsePicked(r.stdout));
      cx.notify();
    });
  }

  addFiles(paths) {
    const r = addAttachments(this.attachments, paths);
    this.attachments = r.list;
    if (r.skipped.length) this.replyStatus = { kind: "error", text: `${r.skipped.length} file(s) not added (at most 5 attachments, regular files only)` };
    else if (this.replyStatus?.kind === "error") this.replyStatus = null;
  }

  /**
   * Enter: the message shows at once as "sending…" and the box empties, the send runs behind it. If it fails the
   * message is taken back out, the text returns to the box (when it is empty) and the error shows under it. A retry of
   * the same text reuses the idempotency key, so a send that did go through but timed out cannot post twice.
   */
  submitReply(cx) {
    if (!this.input) return;
    const content = this.input.content();
    const text = content.text.trim();
    const files = this.attachments;
    const it = this.replyItem;
    if ((!text && files.length === 0) || !it) return;
    const comment = this.replyMode === "comment";
    const chat = comment ? undefined : toChatText(content).trim();
    const inThread = this.inThread;
    const target = this.target?.id;
    const sig = [chat ?? text, inThread, target, ...files.map((f) => f.path)].join("\u0000");
    const draft = this.pending?.sig === sig ? this.pending : { sig, key: "inbox-" + Math.random().toString(36).slice(2, 14) };
    this.pending = null;
    const mine = pendingLine(++this.outboxCount, withAttachments(text, files));
    this.outbox = [...this.outbox, mine];
    this.input.set_value("");
    this.attachments = [];
    this.mention = null;
    this.replyStatus = null;
    this.followEnd = true;
    this.armScroll(cx);
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await sendReply(run_, it, text, {
        inThread, target, key: draft.key, attachments: files, ...(comment ? { elements: toCommentElements(content) } : { chat }),
      });
      if (r.error) {
        this.outbox = r.line ? settle(this.outbox, mine.id, r.line) : drop(this.outbox, mine.id);
        this.pending = draft;
        // Put back what did not go out, unless something new was typed meanwhile. A chip survives only when the whole text returns.
        const back = r.unsent ?? { text, attachments: files };
        if (this.input.value().trim() === "" && back.text) this.input.set_value(back.text === text ? content : back.text);
        if (back.attachments.length) this.attachments = addAttachments(this.attachments, back.attachments.map((f) => f.path)).list;
        this.replyStatus = { kind: "error", text: r.error };
      } else {
        this.outbox = settle(this.outbox, mine.id, r.line);
        if (this.target?.id === target) this.target = null; // the next reply goes to the latest message again
        this.replyStatus = { kind: "sent", text: this.replyMode === "comment" ? "Comment sent to the Base record" : inThread ? "Sent in the thread" : it.kind === "group" ? "Sent to the group" : "Sent" };
      }
      cx.notify();
    });
  }

  /** A picture is downloaded only when asked for, into a private folder that close() empties. */
  showImage(messageId, key, cx) {
    const id = messageId + ":" + key;
    if (this.images[id]?.state === "loading" || this.images[id]?.state === "ok") return;
    // A picture makes the conversation taller: a reader at the end stays at the end.
    const atEnd = this.atEnd();
    this.images[id] = { state: "loading" };
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await downloadImage(run_, appHome(), messageId, key);
      this.images[id] = r.error ? { state: "error", error: r.error } : { state: "ok", path: r.path, width: r.width, height: r.height };
      if (atEnd) this.armScroll(cx);
      cx.notify();
    });
  }

  /** Whether the conversation is scrolled to its end (or has nothing to scroll). */
  atEnd() {
    try {
      return this.scroll.offset().y + this.scroll.viewport_size().height >= this.scroll.content_size().height - 1;
    } catch {
      return false;
    }
  }

  /** Ask for the conversation to be scrolled to its end. The layout settles over a few frames (bubbles, avatars, pictures),
   *  so the request is made on three renders within SCROLL_SETTLE_MS, two of them caused by timers. */
  armScroll(cx) {
    this.scrollToEnd = 3;
    this.scrollAt = Date.now();
    for (const ms of [120, 360]) cx.timer.after(ms, (c) => { if (this.previewId) c.notify(); });
  }

  renderPreview() {
    const now = Date.now();
    const it = this.previewItem();
    const dismiss = () => closeOverlay(this.overlayId);
    const h = this.history;
    const all = h?.state === "ok" ? [...(h.lines ?? []), ...this.outbox] : [];
    // The second scroll request is for the layout to settle; a render much later (a poll, a clock tick) must not move
    // the conversation the reader has scrolled by then.
    if (this.mr && this.mr.tab !== "chat") this.scrollAt = Date.now(); // the conversation is not shown: its scroll waits for the tab
    if (this.scrollToEnd && Date.now() - this.scrollAt > SCROLL_SETTLE_MS) this.scrollToEnd = 0;
    if (this.scrollToEnd && all.length && (!this.mr || this.mr.tab === "chat")) {
      // a Lark conversation opens at its end, where the newest message is; a GitLab discussion at the note that made the item
      const hl = this.followEnd || it?.source === "lark" ? -1 : all.findIndex((l) => l.hl);
      // the message that made the item, else (and after I send) the footer after the lines; plus the "loading the first message" row
      this.scroll.scroll_to_item(hl >= 0 ? hl : all.length);
      this.scrollToEnd--; // twice: the first request can land before every bubble has its height
    }
    const mrView = this.mr ? this.mr.view(h?.state === "ok" ? h.lines : [], h?.mr ?? null) : null;
    if (mrView?.tab === "changes") {
      const to = mrView.takeScroll(); // a chip jump or a new file: the diff scrolls to the row or to its top
      if (to !== null) mrView.scrollDiff(to);
    }
    const shown = it && h?.state === "ok" ? { ...it, lines: all } : it;
    return previewView({
      theme: theme(),
      now,
      item: shown,
      loading: h?.state === "loading",
      thread: h?.state === "ok" && Boolean(h.thread),
      images: this.images ?? {},
      scroll: this.scroll,
      mr: mrView,
      loadError: h?.state === "error" ? h.error : null,
      space: it && it.source === "gitlab" ? matchSpace(it.project ?? null, spaces()) : null,
      // The button of a Services Focus merge request that hands it to the `item_menu` mod (empty: no such mod, no button).
      assignLabel: it?.focus && this.itemMenu ? "Assign to agent" : "",
      reply: this.replyMode && it ? {
        input: this.input,
        to: this.target ? this.target.label : this.replyTo,
        explicit: Boolean(this.target),
        targetId: this.replyMode === "chat" ? (this.target?.id ?? replyTarget(this.replyItem)) : null,
        clearTarget: () => { this.target = null; this.inThread = defaultInThread(this.replyItem); },
        hasText: this.input.value().trim() !== "" || this.attachments.length > 0,
        keyFocus: this.keyFocus,
        mention: this.mention ? this.mentionView() : null,
        attachments: this.attachments,
        canAttach: this.replyMode === "chat",
        canPick: window()?.platform === "macos",
        pick: (m, cx) => this.pickMention(m, cx),
        attach: (cx) => this.pickFiles(cx),
        detach: (i) => { this.attachments = this.attachments.filter((_, k) => k !== i); },
        drop: (paths, cx) => { if (this.replyMode === "chat") { this.addFiles(paths); cx.notify(); } },
        onKey: (e, cx) => this.onMentionKey(e, cx),
        status: this.replyStatus,
        canThread: this.replyMode === "chat",
        inThread: this.inThread,
        note: this.replyMode === "comment" ? "Becomes a comment on this Base record (shown in the record's comment panel)." : "",
        toggleThread: () => { this.inThread = !this.inThread; },
        submit: (cx) => this.submitReply(cx),
      } : null,
      actions: {
        // The menu of one message: the two replies (Lark chat) and the entry of the `item_menu` mod. null = no menu.
        menuFor: (line) => {
          if (!it) return null;
          const entries = messageMenu(it, line, { mode: this.replyMode, extra: this.itemMenu ? this.itemLabel : "" });
          if (entries.length === 0) return null;
          return {
            entries,
            open: this.menuOpen === line.id,
            setOpen: (open) => { this.menuOpen = open ? line.id : this.menuOpen === line.id ? null : this.menuOpen; },
            pick: (entry, from) => {
              this.menuOpen = null;
              if (entry === "external") openOverlay({ mod: this.itemMenu, props: itemMenuProps(it, line), kind: "popup", ...place(from) });
              else this.chooseTarget(line, entry === "thread");
            },
          };
        },
        close: dismiss,
        // A merge request from Services Focus: the `item_menu` mod gets its link, as it does for a message.
        // It opens above the button (its size is fixed so the place can be worked out); without the button's place the app puts it at the pointer.
        assign: (from) => {
          if (!it || !this.itemMenu) return;
          const at = aboveAt(from, Number(settings()?.zoom), ASSIGN_POPUP);
          openOverlay({ mod: this.itemMenu, props: itemMenuProps(it, {}), kind: "popup", ...ASSIGN_POPUP, ...(at ? { at } : {}) });
        },
        showImage: (messageId, key, cx) => this.showImage(messageId, key, cx),
        openImage: (path) => openOverlay({ mod: "inbox", props: { image: path }, kind: "dialog", width: 0.7, height: 0.85 }),
        openLink: (url) => openUrl(url),
        open: (id) => { if (it?.url) openUrl(it.url); putState(markRead(getState(), id)); dismiss(); },
        goSpace: (spaceId) => { run("space.select", { id: spaceId }); dismiss(); },
        done: (id) => { putState(markDone(getState(), id)); dismiss(); },
        snooze: (id) => { putState(snooze(getState(), id, Date.now() + SNOOZE_MS)); dismiss(); },
      },
    });
  }

  tick(cx) {
    this.ticks++;
    const now = Date.now();
    this.updateBadge(now);
    if (this.ticks % 30 === 0) cx.notify(); // keep the "5m ago" labels fresh
    this.focusTick(cx, now);
    if (cycleStuck(this.busy, this.lastStart, now)) { this.gen++; this.busy = false; } // a poll that never finished: start anew, ignore it if it ever ends
    if (checking() || this.busy) return;
    if (now - this.lastStart < this.config.interval_seconds * 1000) return;
    const lock = tryAcquire(shared(LOCK_KEY), this.owner, now, this.config.interval_seconds * 2000 + 30_000);
    if (!lock.acquired) return;
    setShared(LOCK_KEY, lock.lock);
    this.lastStart = now;
    this.busy = true;
    const gen = this.gen;
    cx.spawn(async (cx) => {
      try {
        await this.cycle(now, gen);
      } catch (e) {
        if (gen === this.gen) setShared(STATUS_KEY, { ...getStatus(), errors: { inbox: String(e?.message ?? e) } });
      } finally {
        if (gen === this.gen) this.busy = false;
        cx.notify();
      }
    });
  }

  /** Reads the open merge requests of the focus services while the GitLab tab is showing: now, then every poll interval. */
  focusTick(cx, now) {
    if (checking() || this.focusBusy || !focusVisible(this.filter)) return;
    if (dockState(findNode(layout(), SIDE_ID)).collapsed || window()?.visible === false) return;
    if (!this.focusDirty && now - this.focusAt < this.config.interval_seconds * 1000) return;
    this.focusDirty = false;
    this.focusAt = now;
    this.focusBusy = true;
    cx.spawn(async (cx) => {
      try {
        await this.loadFocus(cx);
      } catch (e) {
        for (const p of this.focusServices) this.focusData[p] = { state: "error", error: String(e?.message ?? e) };
      } finally {
        this.focusBusy = false;
        cx.notify();
      }
    });
  }

  async loadFocus(cx) {
    const cfg = parseConfig(await readTextFile(appHome() + "/inbox/config.json").catch(() => null)).config;
    this.focusServices = cfg.gitlab_services_focus;
    for (const p of Object.keys(this.focusData)) if (!this.focusServices.includes(p)) delete this.focusData[p];
    if (this.focusSel !== FOCUS_ALL && !this.focusServices.includes(this.focusSel)) this.focusSel = FOCUS_ALL;
    for (const p of this.focusServices) if (!this.focusData[p]) this.focusData[p] = { state: "loading" };
    cx.notify();
    const wanted = this.focusSel === FOCUS_ALL ? this.focusServices : [this.focusSel];
    for (const p of wanted) {
      const r = await fetchServiceMrs(run_, cfg, p);
      // A service that failed after it had loaded keeps its last list; only a first failure shows as an error.
      if (r.error) this.focusData[p] = this.focusData[p]?.mrs ? { ...this.focusData[p], error: r.error } : { state: "error", error: r.error };
      else this.focusData[p] = { state: "ok", mrs: r.mrs };
      cx.notify();
    }
  }

  endDrag() {
    if (!this.dragFrom) return false;
    this.dragFrom = null;
    setShared(FRAC_KEY, this.focusFrac);
    return true;
  }

  openFocusMr(row) {
    openOverlay({ mod: "inbox", props: { preview: row.id, mr: row }, kind: "dialog", width: 0.8, height: 0.85 });
  }

  async cycle(startedAt, gen) {
    const text = await readTextFile(appHome() + "/inbox/config.json").catch(() => null);
    const parsed = parseConfig(text);
    this.config = parsed.config;
    const sources = [gitlabSource(run_), larkDmSource(run_, getSelfId), larkGroupSource(run_, getSelfId)];
    const results = await runCycle({ sources, config: this.config, state: getState(), now: startedAt });
    if (gen !== this.gen) return; // it was given up on while it ran: a newer poll owns the state
    // Apply to the CURRENT state: the user may have clicked while the fetches were running.
    const r = applyResults(relevel(getState(), this.config), results, startedAt, this.config.interval_seconds * 1000);
    putState(r.state);
    setShared(STATUS_KEY, {
      warnings: [...parsed.warnings.filter((w) => !w.includes("not found")), ...r.warnings],
      errors: r.errors,
      intervalSeconds: this.config.interval_seconds,
    });
    this.announce(r);
    this.updateBadge(Date.now());
  }

  announce(r) {
    const list = spaces();
    for (const it of r.toNotify) {
      const space = it.source === "gitlab" ? matchSpace(it.project ?? null, list) : null;
      notify({
        title: (it.source === "gitlab" ? "GitLab · " : "Lark · ") + kindLabel(it.kind),
        body: cleanTitle(it.title, 120),
        level: "info",
        ...(space ? { action: { name: "space.select", args: { id: space } } } : {}),
      });
    }
    for (const s of r.summaries) {
      notify({ title: (s.source === "gitlab" ? "GitLab" : "Lark") + ": +" + s.count + " more", level: "info" });
    }
  }

  updateBadge(now) {
    const n = unreadCount(getState(), now);
    const text = n > 0 ? String(n) : null;
    if (text !== this.badge) {
      this.badge = text;
      setBadge(text);
    }
  }

  render(_cx) {
    if (this.imagePath) return imageView({ theme: theme(), path: this.imagePath, close: () => closeOverlay(this.overlayId) });
    if (this.previewId) return this.renderPreview();
    const now = Date.now();
    const st = getState();
    const lastSync = Math.max(0, ...Object.values(st.lastOk ?? {}));
    const spaceList = spaces();
    const dock = dockState(findNode(layout(), SIDE_ID));
    const query = parseQuery(this.query);
    const ctx = {
      theme: theme(),
      now,
      dock,
      rail: railCounts(selectItems(st, "all", now)),
      search: { input: this.searchInput, active: this.query.trim() !== "" },
      focus: focusVisible(this.filter) && this.focusServices.length > 0 ? {
        services: serviceLabels(this.focusServices),
        selected: this.focusSel,
        open: this.focusOpen,
        ...pickRows(this.focusData, this.focusSel),
        setOpen: (open) => { this.focusOpen = open; },
        select: (path) => { this.focusSel = path; this.focusDirty = true; },
        openMr: (row) => this.openFocusMr(row),
        height: splitHeight(this.focusFrac, this.colH),
        startDrag: (y) => { this.dragFrom = { y, frac: this.focusFrac }; },
        // Moves the divider with the pointer; a move with the button no longer held ends the drag (released outside the window).
        drag: (y, pressed) => {
          if (!this.dragFrom) return false;
          if (!pressed) return this.endDrag();
          this.focusFrac = fracFromDrag(this.dragFrom.frac, y - this.dragFrom.y, this.colH);
          return true;
        },
        endDrag: () => this.endDrag(),
      } : null,
      filter: this.filter,
      items: selectItems(st, this.filter, now).filter((it) => matchItem(it, query)),
      unread: unreadCount(st, now),
      spaceFor: (it) => matchSpace(it.project ?? null, spaceList),
      footer: { lastSync, ...getStatus() },
      actions: {
        setFilter: (f, cx) => { this.filter = f; if (focusVisible(f)) { this.focusDirty = true; if (cx) this.focusTick(cx, Date.now()); } },
        preview: (id) => this.openPreview(id),
        toggleDock: () => this.toggleDock(),
        setColumnHeight: (h) => { if (Math.abs(h - this.colH) < 0.5) return false; this.colH = h; return true; },
        clearSearch: () => { this.searchInput.set_value(""); this.query = ""; },
      },
    };
    return dock.collapsed ? railView(ctx) : inboxView(ctx);
  }

  /** Folds the right-hand column to a rail, or opens it at the width it had. Does nothing while the inbox sits in the left sidebar. */
  toggleDock() {
    const node = findNode(layout(), SIDE_ID);
    if (!node) return;
    if (!dockState(node).collapsed) setShared(WIDTH_KEY, node.size?.px);
    run("layout.resize", { id: SIDE_ID, px: nextWidth(node, shared(WIDTH_KEY)) });
  }

  close() {
    this.searchInput?.release();
    if (this.previewId) {
      sweepImages({ readdir, unlink }, appHome()); // the popup is closing: take its pictures off the disk
      this.scroll?.release();
      this.mr?.close();
      for (const s of this.mrScrolls ?? []) s.release();
    }
    // Let the next copy (or the reloaded one) poll right away instead of waiting for the lock to age out.
    if (this.owner && shared(LOCK_KEY)?.owner === this.owner) setShared(LOCK_KEY, null);
  }
}

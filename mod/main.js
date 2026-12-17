// Inbox: GitLab + Lark notifications in the sidebar. This file is the only one that talks to herdr;
// everything else (config, store, poll, sources, formatting) is pure and unit-tested.
import { View } from "gpui-kit";
import { InputState, ScrollHandle } from "gpui-base";
import {
  exec, theme, window, notify, setBadge, shared, setShared, run, nextCommand,
  appHome, readTextFile, spaces, checking, props, openOverlay, closeOverlay, settings,
} from "herdr";
import { readdir, unlink } from "fs/promises";
import { parseConfig } from "./config.js";
import { emptyState, loadState, markRead, markAllRead, markDone, snooze, selectItems, unreadCount, relevel } from "./store.js";
import { runCycle, applyResults } from "./poll.js";
import { tryAcquire } from "./lock.js";
import { wrapExec, withDirectLark } from "./shell.js";
import { gitlabSource, fetchDiscussion } from "./gitlab.js";
import { downloadImage, sweepImages } from "./img.js";
import { fetchSelfId, larkDmSource, larkGroupSource, fetchHistory } from "./lark.js";
import { replyMode, replyLabel, defaultInThread, sendReply } from "./reply.js";
import { pendingLine, settle, drop } from "./outbox.js";
import { matchSpace } from "./spaces.js";
import { itemMenuProps, menuAt } from "./menu.js";
import { cleanText, cleanTitle } from "./text.js";
import { kindLabel } from "./format.js";
import { inboxView, previewView, imageView } from "./ui.js";

const STATE_KEY = "inbox.state";
const LOCK_KEY = "inbox.lock";
const TICK_MS = 1000;
const SNOOZE_MS = 3600_000;
// Where the message menu opens, as the part of the overlay spec it adds: under the icon pressed, else the app's default.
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
      this.overlayId = p.overlay;
      this.setupPreview(cx);
      return;
    }
    this.owner = Math.random().toString(36).slice(2); // per copy: module scope is shared by all copies
    sweepImages({ readdir, unlink }, appHome()); // pictures left behind by a popup that never closed cleanly
    run_("lark-cli", ["--version"]).catch(() => {}); // find node and lark-cli now, so the first popup is not the one that waits
    this.filter = "all";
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
  }

  openPreview(id) {
    putState(markRead(getState(), id));
    const it = getState().items[id];
    const replyable = Boolean(it && it.source === "lark");
    // Width and height are shares of the window, not pixels.
    // A dialog with a reply box is modal: a stray click beside it must not throw away a draft or hide a send in flight.
    openOverlay({ mod: "inbox", props: { preview: id }, kind: "dialog", width: 0.55, height: replyable ? 0.82 : 0.6, ...(replyable ? { modal: true } : {}) });
  }

  /**
   * Popup copy only. Message text is never stored: a Lark conversation is read live from Lark and a GitLab discussion live
   * from GitLab when the popup opens, and lives only in this copy's memory. A message in a thread shows that thread.
   * The reply box appears when the history is known, because only then is the message being replied to.
   */
  setupPreview(cx) {
    const it = getState().items[this.previewId];
    this.replyMode = null;
    this.replyReady = false;
    this.outbox = []; // what I sent from this popup, shown after the loaded history
    this.outboxCount = 0;
    this.followEnd = false;
    this.replyStatus = null;
    this.pending = null;
    this.history = null;
    this.images = {};
    this.scroll = ScrollHandle.new(); // the conversation opens at its newest message
    this.scrollToEnd = 0;
    this.scrollAt = 0;
    // The mod a message's menu icon opens (config.json `item_menu`). Empty: no icon, nothing changes.
    this.itemMenu = "";
    cx.spawn(async (cx) => {
      const text = await readTextFile(appHome() + "/inbox/config.json").catch(() => null);
      this.itemMenu = parseConfig(text).config.item_menu;
      cx.notify();
    });
    if (!it) return;
    if (it.source === "gitlab") {
      if (!it.ref) return;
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
        this.history = r.error ? { state: "error", error: r.error } : { state: "ok", lines: r.lines, thread: true };
        this.scrollToEnd = 2;
        this.scrollAt = Date.now();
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
        r = await fetchHistory(run_, it, selfId, { trace });
      } catch (e) {
        r = { error: String(e?.message ?? e) };
      }
      if (r.error) {
        this.history = { state: "error", error: r.error };
        this.enableReply(it, []);
      } else {
        this.history = { state: "ok", lines: r.lines, thread: Boolean(r.thread) };
        this.scrollToEnd = 2;
        this.scrollAt = Date.now();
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
    const placeholder = it.kind === "base" ? "Tulis komentar di record ini…" : it.kind === "group" ? "Balas di grup ini…" : "Balas ke " + (who || "pengirim") + "…";
    this.input = InputState.new({ placeholder });
    this.input.on("submit", (_e, cx) => this.submitReply(cx));
    this.input.on("change", (_e, cx) => cx.notify());
  }

  /**
   * Enter: the message shows at once as "mengirim…" and the box empties, the send runs behind it. If it fails the
   * message is taken back out, the text returns to the box (when it is empty) and the error shows under it. A retry of
   * the same text reuses the idempotency key, so a send that did go through but timed out cannot post twice.
   */
  submitReply(cx) {
    if (!this.input) return;
    const text = this.input.value().trim();
    const it = this.replyItem;
    if (!text || !it) return;
    const inThread = this.inThread;
    const draft = this.pending?.text === text && this.pending?.inThread === inThread ? this.pending : { text, inThread, key: "inbox-" + Math.random().toString(36).slice(2, 14) };
    this.pending = null;
    const mine = pendingLine(++this.outboxCount, text);
    this.outbox = [...this.outbox, mine];
    this.input.set_value("");
    this.replyStatus = null;
    this.followEnd = true;
    this.scrollToEnd = 2;
    this.scrollAt = Date.now();
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await sendReply(run_, it, text, { inThread, key: draft.key });
      if (r.error) {
        this.outbox = drop(this.outbox, mine.id);
        this.pending = draft;
        if (this.input.value().trim() === "") this.input.set_value(text);
        this.replyStatus = { kind: "error", text: r.error };
      } else {
        this.outbox = settle(this.outbox, mine.id, r.line);
        this.replyStatus = { kind: "sent", text: this.replyMode === "comment" ? "Komentar terkirim ke record Base" : it.kind === "group" ? (inThread ? "Terkirim di thread" : "Terkirim ke grup") : "Terkirim" };
      }
      cx.notify();
    });
  }

  /** A picture is downloaded only when asked for, into a private folder that close() empties. */
  showImage(messageId, key, cx) {
    const id = messageId + ":" + key;
    if (this.images[id]?.state === "loading" || this.images[id]?.state === "ok") return;
    this.images[id] = { state: "loading" };
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await downloadImage(run_, appHome(), messageId, key);
      this.images[id] = r.error ? { state: "error", error: r.error } : { state: "ok", path: r.path };
      cx.notify();
    });
  }

  renderPreview() {
    const now = Date.now();
    const it = getState().items[this.previewId] ?? null;
    const dismiss = () => closeOverlay(this.overlayId);
    const h = this.history;
    const all = h?.state === "ok" ? [...(h.lines ?? []), ...this.outbox] : [];
    // The second scroll request is for the layout to settle; a render much later (a poll, a clock tick) must not move
    // the conversation the reader has scrolled by then.
    if (this.scrollToEnd && Date.now() - this.scrollAt > SCROLL_SETTLE_MS) this.scrollToEnd = 0;
    if (this.scrollToEnd && all.length) {
      const hl = this.followEnd ? -1 : all.findIndex((l) => l.hl);
      // the message that made the item, else (and after I send) the footer after the lines; plus the "loading the first message" row
      this.scroll.scroll_to_item(hl >= 0 ? hl : all.length);
      this.scrollToEnd--; // twice: the first request can land before every bubble has its height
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
      loadError: h?.state === "error" ? h.error : null,
      space: it && it.source === "gitlab" ? matchSpace(it.project ?? null, spaces()) : null,
      reply: this.replyMode && it ? {
        input: this.input,
        to: this.replyTo,
        hasText: this.input.value().trim() !== "",
        status: this.replyStatus,
        canThread: this.replyItem?.kind === "group",
        inThread: this.inThread,
        note: this.replyMode === "comment" ? "Jadi komentar di record Base ini (muncul di panel komentar record)." : "",
        toggleThread: () => { this.inThread = !this.inThread; },
        submit: (cx) => this.submitReply(cx),
      } : null,
      actions: {
        ...(this.itemMenu && it ? { itemMenu: (line, from) => openOverlay({ mod: this.itemMenu, props: itemMenuProps(it, line), kind: "popup", ...place(from) }) } : {}),
        close: dismiss,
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
    if (checking() || this.busy) return;
    if (now - this.lastStart < this.config.interval_seconds * 1000) return;
    const lock = tryAcquire(shared(LOCK_KEY), this.owner, now, this.config.interval_seconds * 2000 + 30_000);
    if (!lock.acquired) return;
    setShared(LOCK_KEY, lock.lock);
    this.lastStart = now;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        await this.cycle(now);
      } catch (e) {
        setShared(STATUS_KEY, { ...getStatus(), errors: { inbox: String(e?.message ?? e) } });
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  async cycle(startedAt) {
    const text = await readTextFile(appHome() + "/inbox/config.json").catch(() => null);
    const parsed = parseConfig(text);
    this.config = parsed.config;
    const sources = [gitlabSource(run_), larkDmSource(run_, getSelfId), larkGroupSource(run_, getSelfId)];
    const results = await runCycle({ sources, config: this.config, state: getState(), now: startedAt });
    // Apply to the CURRENT state: the user may have clicked while the fetches were running.
    const r = applyResults(relevel(getState(), this.config), results, startedAt, this.config.interval_seconds * 1000);
    putState(r.state);
    setShared(STATUS_KEY, {
      warnings: [...parsed.warnings.filter((w) => !w.includes("tidak ada")), ...r.warnings],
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
      notify({ title: (s.source === "gitlab" ? "GitLab" : "Lark") + ": +" + s.count + " lagi", level: "info" });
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
    return inboxView({
      theme: theme(),
      now,
      filter: this.filter,
      items: selectItems(st, this.filter, now),
      unread: unreadCount(st, now),
      spaceFor: (it) => matchSpace(it.project ?? null, spaceList),
      footer: { lastSync, ...getStatus() },
      actions: {
        setFilter: (f) => { this.filter = f; },
        preview: (id) => this.openPreview(id),
      },
    });
  }

  close() {
    if (this.previewId) {
      sweepImages({ readdir, unlink }, appHome()); // the popup is closing: take its pictures off the disk
      this.scroll?.release();
    }
    // Let the next copy (or the reloaded one) poll right away instead of waiting for the lock to age out.
    if (this.owner && shared(LOCK_KEY)?.owner === this.owner) setShared(LOCK_KEY, null);
  }
}

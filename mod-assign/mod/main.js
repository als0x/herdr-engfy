// inbox-assign: opened from the menu of a message in the inbox popup (config item_menu = "inbox-assign").
// One screen: a prompt (a text box that starts with the link of the message), the agents it can go to (running ones, and
// new ones) with a search, and a button that names where it goes. Nothing about skills is known here: what is written in the
// prompt is what the agent gets. Only the link of the message is in it at first, never its text.
// The props come from the inbox mod (see its docs). Settings: ~/.config/herdr-app/inbox-assign/config.json.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Textarea, TextareaState } from "gpui-base";
import { exec, hc, run, theme, props, closeOverlay, agents, knownAgents, home, window, checking, appHome, readTextFile } from "herdr";
import { wrapExec } from "./shell.js";
import { pickLink, linkOfMessage, agentRows, freshChoices, filterDests, defaultDest, sendLabel, parseSettings, shortPath } from "./logic.js";

// herdr-app started from the Dock does not find lark-cli on its PATH: go through the login shell.
const viaShell = wrapExec(exec, "/bin/zsh");
const larkExec = (cmd, args, opts) => (window()?.platform === "macos" ? viaShell : exec)(cmd, args, { timeout: 30_000, ...opts });

const hhmm = (ms) => {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
};
const cut = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export default class Assign extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.p = p;
    this.known = [];
    this.sel = null; // the key of what was clicked; until then the first free agent
    this.sending = false;
    this.sent = null;
    this.error = null;
    this.folder = home(); // where a new agent starts; the settings file changes it
    this.warning = null;
    this.link = { state: "ready", exact: false, value: pickLink({ itemUrl: p.url }) };
    this.keyFocus = cx.focus_handle(); // puts the wrapper on the keyboard path, for Escape and Cmd+Enter
    if (checking()) return;

    this.prompt = TextareaState.new({ placeholder: "Write the instructions for the agent…", rows: 4 });
    this.search = InputState.new({ placeholder: "Send to… (search agents)" });
    this.search.on("change", (_e, cx) => cx.notify());
    this.fillLink(this.link.value, false);
    this.prompt.focus();

    // A Lark message has a link of its own; the item's link only points at its newest message.
    if (p.source === "lark" && /^om_[A-Za-z0-9]+$/.test(String(p.message ?? ""))) {
      this.link = { ...this.link, state: "loading" };
      cx.spawn(async (cx) => {
        let own = null;
        try {
          const r = await larkExec("lark-cli", ["im", "+messages-mget", "--as", "user", "--message-ids", p.message, "--no-reactions", "--format", "json"]);
          if (r.code === 0) own = linkOfMessage(r.stdout, p.message);
        } catch (_) { /* the item's link stays */ }
        this.link = { state: "ready", exact: Boolean(own), value: pickLink({ messageLink: own, itemUrl: p.url }) };
        this.fillLink(this.link.value, true);
        cx.notify();
      });
    }
    cx.spawn(async (cx) => {
      const text = await readTextFile(appHome() + "/inbox-assign/config.json").catch(() => null);
      const s = parseSettings(text, home());
      this.folder = s.folder;
      this.warning = s.warning;
      this.known = freshChoices(await knownAgents().catch(() => []));
      cx.notify();
    });
  }

  /** The link goes into the prompt: it starts there, or is added after what was typed while it was being fetched. */
  fillLink(link, late) {
    if (!link || !this.prompt) return;
    const now = this.prompt.value();
    if (now.includes(link)) return;
    if (now.trim() === "") {
      this.prompt.set_value(link);
      this.prompt.set_selected_range({ start: 0, end: 0 }); // the caret in front: a command goes before the link
    } else if (late) {
      this.prompt.set_value(now.replace(/\s+$/, "") + "\n" + link);
    }
  }

  ready(dest) {
    return Boolean(dest) && this.prompt.value().trim() !== "" && !this.sending;
  }

  send(dest, cx) {
    if (!this.ready(dest)) return;
    const text = this.prompt.value().trim();
    if (dest.type === "new") {
      run("tab.new", { name: "assign", folder: this.folder, argv: dest.run, task: text, focus: false });
      this.sent = { title: "New agent opened: " + dest.name, text };
      cx.notify();
      return;
    }
    this.sending = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["send", dest.address, text]);
        if (r.code !== 0) throw new Error(cut(r.stderr || r.stdout, 160) || "hc send failed");
        this.sent = { title: "Sent to " + dest.name, text };
      } catch (e) {
        this.error = cut(e?.message ?? e, 160);
      }
      this.sending = false;
      cx.notify();
    });
  }

  render(_cx) {
    const t = theme();
    const root = v_flex().id("assign").size_full().p(16).gap(14).bg(t.popover).text_size(13).text_color(t.foreground);
    if (!this.prompt) return root;
    const close = () => closeOverlay(props()?.overlay);
    const p = this.p;
    const who = [cut(p.who, 40), typeof p.time === "number" ? hhmm(p.time) : ""].filter(Boolean).join(" · ") || "Message";
    const header = v_flex().gap(2)
      .child(div().text_size(12).text_color(t.muted).child("Assign to agent"))
      .child(div().text_size(14).font_semibold().truncate().child(who));

    // Sent: what went to the agent. Escape (or a press outside) closes it.
    if (this.sent) {
      return root
        .child(header)
        .child(div().font_semibold().text_color(t.done).child("✓ " + this.sent.title))
        .child(div().px(11).py(9).rounded(8).border(1).border_color(t.border).bg(t.background).text_size(12).child(this.sent.text))
        .child(h_flex().justify_end().child(
          h_flex().id("as-again").h(30).px(12).items_center().rounded(7).border(1).border_color(t.border).text_size(12)
            .hover((s) => s.bg(t.hover)).cursor_pointer()
            .on_click((_e, cx) => { this.sent = null; cx.notify(); }).child("Send to another agent")));
    }

    const running = agentRows(agents());
    const fresh = this.known;
    const q = this.search.value();
    const ag = filterDests(running, q);
    const nw = filterDests(fresh, q);
    const all = [...running, ...fresh];
    const dest = all.find((d) => d.key === this.sel) ?? defaultDest(running, fresh);
    const ok = this.ready(dest);
    const dot = (s) => (s === "working" ? t.working : s === "blocked" ? t.blocked : s === "done" ? t.done : t.idle);

    const section = (label) => div().px(10).pt(8).pb(3).text_size(11).font_semibold().text_color(t.muted).child(label);
    const row = (d, i) => {
      const on = dest?.key === d.key;
      return h_flex().id("as-r-" + i + d.key).gap(10).px(10).py(6).rounded(8).items_center().cursor_pointer()
        .bg(on ? t.accent : t.background).text_color(on ? t.accent_foreground : t.foreground)
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => { this.sel = d.key; cx.notify(); })
        .child(d.type === "agent"
          ? div().size(8).rounded(4).flex_none().bg(dot(d.status))
          : div().w(8).flex_none().text_color(on ? t.accent_foreground : t.accent).child("+"))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().font_semibold().truncate().child(cut(d.name, 40)))
          .when(d.type === "agent", (el) => el.child(div().text_size(11).truncate().text_color(on ? t.accent_foreground : t.muted).child(cut(d.where, 60)))))
        .when(d.type === "agent", (el) => el.child(div().text_size(11).text_color(on ? t.accent_foreground : t.muted).child(d.busy ? (d.status === "working" ? "busy" : d.status) : "idle")));
    };

    const list = v_flex().id("as-list").flex_1().min_h(0).overflow_y_scrollbar().p(4).gap(1)
      .when(ag.length > 0, (el) => el.child(section("Active · " + ag.length)).children(ag.map(row)))
      .when(nw.length > 0, (el) => el.child(section("New agent in " + shortPath(this.folder, home()))).children(nw.map(row)))
      .when(ag.length + nw.length === 0, (el) => el.child(div().px(10).py(8).text_size(12).text_color(t.muted)
        .child(all.length === 0 ? "No agent is running or installed." : "No agent matches.")));

    const status = this.link.state === "loading" ? "Fetching the message link…"
      : !this.link.value ? "There is no valid link for this message."
      : p.source === "lark" && !this.link.exact ? "The message link could not be fetched; the item's link (its newest message) was used." : null;

    return root
      .track_focus(this.keyFocus)
      .on_key_down((e, cx) => {
        if (e.keystroke === "escape") { close(); cx.stop_propagation(); }
        else if (/^(cmd|ctrl|secondary)-enter$/.test(e.keystroke)) { this.send(dest, cx); cx.stop_propagation(); }
      })
      .child(header)
      .child(v_flex().gap(6)
        .child(div().text_size(12).font_semibold().child("Prompt"))
        .child(Textarea.new(this.prompt).w_full().px(8).py(6).rounded(9).border(1).border_color(t.accent).bg(t.background).text_size(13))
        .when(Boolean(status), (el) => el.child(div().text_size(11).text_color(this.link.state === "loading" ? t.muted : t.working).child(status))))
      .child(v_flex().flex_1().min_h(0).rounded(10).border(1).border_color(t.border).bg(t.background).overflow_hidden()
        .child(h_flex().h(38).px(12).flex_none().items_center().border_b(1).border_color(t.border)
          .child(Input.new(this.search).flex_1().min_w(0).h_full().text_size(13).text_color(t.foreground)))
        .child(list))
      .when(Boolean(this.error), (el) => el.child(div().text_size(11).text_color(t.blocked).child("Failed: " + this.error)))
      .when(Boolean(this.warning), (el) => el.child(div().text_size(11).text_color(t.working).child(this.warning)))
      .child(h_flex().id("as-send").h(38).flex_none().items_center().justify_center().rounded(9)
        .bg(t.accent).text_color(t.accent_foreground).font_semibold().text_size(13)
        .when(!ok, (el) => el.opacity(0.45))
        .when(ok, (el) => el.cursor_pointer().on_click((_e, cx) => { this.send(dest, cx); cx.notify(); }))
        .child(this.sending ? "Sending…" : sendLabel(dest)));
  }
}

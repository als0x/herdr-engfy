<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/wordmark-dark.svg">
    <img src="assets/readme/wordmark-light.svg" alt="herdr-engfy" width="220">
  </picture>
</p>

<p align="center">
  <b>A herdr-app mod that puts your GitLab todos and Lark messages in one inbox, in a column on the side of the window.</b><br>
  Click an item to read the whole thread or discussion in a popup and reply from there, without leaving herdr.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/configuration.md">Configuration</a> ·
  <a href="docs/popup.md">The popup</a>
</p>

<p align="center">
  <a href="https://github.com/herdrdev/herdr-app"><img src="https://img.shields.io/badge/herdr--app-mod-2f6feb" alt="A herdr-app mod" height="20"></a>
  <img src="https://img.shields.io/badge/tested%20on-macOS-555555" alt="Tested on macOS" height="20">
  <img src="https://img.shields.io/badge/dependencies-none-2ea043" alt="No dependencies, no build step" height="20">
</p>

---

<p align="center">
  <img src="assets/readme/inbox-list.png" alt="The EngFy column: an unread count, the filters All, GitLab, Lark and Needs me, a search box, then the list of items with their source, kind, age and sender, and a blue dot on the unread ones" width="230" align="top">
  &nbsp;&nbsp;
  <img src="assets/readme/rail.png" alt="The same column folded to a rail: a « button, a badge with the 5 unread items that need you, and the unread counts of GitLab (3) and Lark (3)" width="40" align="top">
  &nbsp;&nbsp;
  <img src="assets/readme/popup.png" alt="The popup of a Lark group item: the conversation as bubbles with avatars, the message that triggered the item ringed in yellow, a reply box with the Reply in thread checkbox, and the buttons Done, Snooze 1h and Close" width="520" align="top">
  <br>
  <sub>The column open, folded to a rail, and a popup, from the real app. The names and messages are made up.</sub>
</p>

## Why

- **One list for two tools.** GitLab todos (review requested, mentioned, pipeline failed, assigned) and Lark DMs, groups and Base notifications sit in the same list, in a column on the right of the window that folds to a thin rail, with an unread count on the Dock icon.
- **Find it fast.** A search box filters the list: `gitlab:payments`, `lark:chat:alice` or plain words.
- **You choose what makes noise.** Each kind is `notify`, `list` or `off`. Name the Lark groups that may interrupt you; the rest still show up, silently.
- **Read in context.** A click opens a popup with the whole Lark thread or GitLab discussion, replies nested under their comment, and the message that triggered the item highlighted. A merge request also has Changes (the diff, file by file) and Pipeline (stages and job logs) tabs, read live from GitLab and never stored.
- **Reply without switching.** Answer a Lark message (in the thread, if you want) or comment on a Lark Base record from the popup.
- **Nothing is kept.** Message text is read live when the popup opens and is never written to disk. A Lark thread opens in about 1.2 s.
- **Plain JavaScript.** ES modules, no build step, no dependencies. Your tokens stay with `glab` and `lark-cli`.

## Install

You need herdr-app with mod support, [`glab`](https://gitlab.com/gitlab-org/cli) logged in to your GitLab host (`glab auth status`) and `lark-cli` logged in as a **user** (`lark-cli auth status` shows `identities.user`).

```sh
git clone https://github.com/als0x/herdr-engfy.git && cd herdr-engfy
herdr-app do layout.clone '{"name":"main","as":"main-inbox"}'   # once: shipped layouts are read-only
scripts/install.sh                                              # copies the mod, adds the Inbox column (right side) to main-inbox
$EDITOR ~/.config/herdr-app/inbox/config.json                   # set gitlab.host
```

Select the `main-inbox` layout in herdr-app. `scripts/install.sh` is safe to re-run (the mod hot-reloads, so that is also how you update), and `scripts/install.sh --uninstall` removes the mod and the layout column but keeps your config. An older install put the block in the left sidebar: re-running the script moves it to the right.

## Quick start

1. Install as above. The script ends with `installed. The mod reloads by itself; the active layout must be main-inbox.`
2. The first poll after every start is **silent**: whatever is pending becomes the baseline, so you do not get a burst of toasts. Only what arrives afterwards notifies.
3. Click an item. The popup loads the conversation, scrolls to the message that triggered the item and marks it read.
4. Use *Open* for the source, *Done* to clear it, *Snooze 1h* to hide it for an hour. Press Enter in the reply box to send.

**Search.** The box above the filters stays in view while the list scrolls. It filters the items already in the inbox (nothing is fetched or stored) and combines with the filter chips:

| Type | Shows |
|---|---|
| `fix login` | any item with all those words in its title, meta line or project |
| `gitlab:payments` | GitLab items whose project contains `payments` |
| `gitlab:payments:invoice exports` | the same, with those words as well |
| `lark:chat:alice` | Lark direct messages and groups with `alice` (`lark:dm:` and `lark:group:` pick one kind) |
| `lark:base:refund` | Lark Base notifications with `refund` |
| `lark:alice` | any Lark item with `alice` |

The first part is case-insensitive, and the `✕` at the end of the box clears it.

**Services Focus.** Under the All and GitLab tabs (not Lark) the column splits in two. The upper half is the list above; the lower half, **Services Focus**, lists the open merge requests (drafts too, marked) of the services you name in `config.json`, newest update first. A dropdown picks *All* or one service; each row shows `!iid`, the author, the age and `Conflict` when the branch cannot merge. A click opens the same popup as an item (Conversation, Changes, Pipeline). Drag the bar between the halves to resize them; the share is remembered.

<p align="center">
  <img src="assets/readme/services-focus.png" alt="The GitLab tab: the list of GitLab items on top, and below it the Services Focus label, a dropdown set to All, and the open merge requests of two services, one marked Draft and one marked Conflict" width="230">
  <br>
  <sub>The GitLab tab with two services in <code>gitlab_services_focus</code>. The names are made up.</sub>
</p>

```json
{ "gitlab_services_focus": ["payments/api", "web/storefront"] }
```

Entries are `group/project` paths, at most 20. With none, the lower half is not shown at all. The merge requests are read (never changed) while the GitLab tab is showing, on every poll interval, and are kept in memory only.

The command palette also has `Inbox: open next unread`, `Inbox: mark all read`, `Inbox: snooze 1h`, `Inbox: sync now` and `Inbox: fold or open the side column`. The `»` button in the Inbox header folds the column to a thin rail, and a click anywhere on the rail opens it again at the width it had. The rail shows a badge in the accent colour with the unread items that need you (a quiet one with the total when none do), then the unread count of GitLab and of Lark, each only when above zero.

A thread popup is laid out like this (a sketch, not a screenshot):

```text
 Lark · Group                                         10:30 · 3m
 Alice: question about the deploy
┌────────────────────────────────────────────────────────────┐
│ (A) Alice  10:05                                            │
│     question about the deploy                               │
│ ── 2 replies ───────────────────────────────────────────── │
│   │ (B) Bob  10:12                                          │
│   │     ok, at 3                                            │
│   │ (C) Carol  10:30   ● the message that triggered this item │
│   │     do not merge yet                                    │
└────────────────────────────────────────────────────────────┘
 Replying to Carol                             [ reply…   ⏎ ]
 [ Open ] [ Done ] [ Snooze 1h ] [ Close ]
```

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/flow-dark.svg">
    <img src="assets/readme/flow-light.svg" alt="glab and lark-cli return todos and chats; the poller runs every 5 to 45 seconds; the inbox list keeps only ids and titles; a click opens a popup; the popup reads the conversation live and does not keep it" width="760">
  </picture>
</p>

A poller runs `glab api` and `lark-cli` every 5 s or more (default 45 s; there is no real-time push), keeps an unread list and raises a toast for what matters. The list holds a title, the link, ids and counts. When you click, the popup asks GitLab or Lark for the conversation right then, so nothing sensitive sits in herdr's shared state. Only one copy of the mod polls at a time, and a failing source backs off while the others keep working.

On macOS, herdr-app started from the Dock has no `node` on its PATH, so commands used to go through a login shell (about 1.2 s each). The mod now finds `node` and `lark-cli` once and runs `lark-cli` directly. Details and measurements are in [The popup](docs/popup.md#speed).

## Configuration

`~/.config/herdr-app/inbox/config.json` is re-read on every poll. A broken file never crashes the mod: it falls back to defaults and says so in the panel footer.

```json
{
  "interval_seconds": 45,
  "gitlab": { "host": "gitlab.example.com" },
  "sources": {
    "gitlab": { "review_requested": "notify", "mentioned": "list", "assigned": "list" },
    "lark": { "dm": "notify", "group": "notify", "base": "notify" }
  },
  "filters": { "lark_groups": ["backend"], "lark_group_only_mention": false }
}
```

| Key | Meaning |
| --- | --- |
| `interval_seconds` | Poll interval, default 45, minimum 5. |
| `sources.<source>.<kind>` | `notify` (list and toast), `list` (silent) or `off`. |
| `filters.lark_groups` | The groups to follow, by name. `["*"]` is every group you follow; with names, those groups are read in full and every other group only shows the messages that @ you. |
| `filters.lark_group_only_mention` | `true`: only group messages that @ you. |
| `filters.lark_bases` | Lark Bases whose automation messages get their own `base` item. |

Every key, the levels, and the Lark Base setup are in [Configuration](docs/configuration.md); a complete file is [`config.example.json`](config.example.json).

## Safety

- **Stored:** the list only (title up to 120 characters, source, link, ids and counts). herdr's `shared.json` is readable by every installed mod, so message bodies never go there.
- **Temporary:** a Lark picture is downloaded only when you click *Show*, into a private folder, and deleted when the popup closes.
- **Writes:** only the reply box writes anything, and only when you press Enter. There is no confirmation and a sent message cannot be quietly taken back. Text only.
- **Credentials:** the mod never sees a token. Authentication belongs to `glab` and `lark-cli`.

## Limits

- Tested on macOS only. Other platforms use the plain command runner and are untried.
- Polling, not push: new items appear within one interval.
- Watches at most 20 Lark groups (the ones you name first, then the most recently active). The footer says when groups were left out.
- A GitLab popup takes 2 to 4 s, because `glab` needs the login shell for its token. A Lark thread takes about 1.2 s.
- GitLab comments are read-only; replying works for Lark and Lark Base only.
- Lark approvals are not implemented: they need the `approval:task:read` scope that the workspace owner has to grant ([notes](docs/spike-results.md)).

## Development

```sh
npm test             # node --test, no dependencies
herdr-app check mod  # herdr's own validation of the mod
```

Everything except `mod/main.js` and `mod/ui.js` is pure and unit-tested; those two are the only files that import `herdr`. The design and the implementation plan are in [`docs/superpowers/`](docs/superpowers/).

## License

[MIT](../LICENSE)

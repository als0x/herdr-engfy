# Configuration

`~/.config/herdr-app/inbox/config.json`, re-read on every poll. A broken file never crashes the mod: it falls back to
defaults and the problem is shown in the panel footer. See [`config.example.json`](../config.example.json).

```json
{
  "interval_seconds": 45,
  "gitlab": { "host": "gitlab.example.com" },
  "sources": {
    "gitlab": { "review_requested": "notify", "build_failed": "notify", "approval_required": "notify", "mentioned": "list", "assigned": "list" },
    "lark": { "dm": "notify", "approval": "notify", "group": "notify" }
  },
  "filters": { "gitlab_projects": [], "lark_groups": ["*"], "lark_group_only_mention": false, "lark_respect_mute": true }
}
```

| Key | Meaning |
| --- | --- |
| `interval_seconds` | Poll interval. Default 45, minimum 5. Short intervals spawn `lark-cli` and `glab` every cycle: if a source errors it backs off, but 5 is aggressive. |
| `preview_messages` | How many messages a Lark popup loads (the newest ones of the chat, or of the thread after its first message). Default `20`; a whole number from 1 to 50, the most Lark returns in one page. More messages take longer to load. |
| `item_menu` | Name of a mod to open from a message's menu in the popup. Empty (default) = no such entry. See [Message menu](#message-menu). |
| `item_menu_label` | What that entry says. Default `More…`; 1 to 40 characters. |
| `gitlab.host` | Your GitLab host, passed to `glab --hostname`. Empty uses glab's default host. |
| `gitlab_services_focus` | Project paths (`group/project`, at most 20) whose open merge requests the **Services Focus** list shows under the All and GitLab tabs. Empty (default) = no such list. See [Services Focus](../README.md#services-focus). |
| `sources.gitlab.<action>` | Level per GitLab todo `action_name`. Kinds not listed (e.g. `unmergeable`, `review_submitted`) are `list`. |
| `sources.lark.dm / group / base / approval` | Level per Lark kind. |
| `filters.gitlab_projects` | Only these projects (by name or `group/project`). Empty = all. |
| `filters.lark_groups` | The Lark groups to follow, by **name**. `["*"]` = every group you follow. `["backend"]` = every message of that group is fetched; any other group only shows the messages that **@ you**. `[]` = only mentions, from every group. Matching ignores case. |
| `filters.lark_bases` | Lark Bases whose automation messages (comment mentions, new comments) get their own `base` item. Each entry is a Base URL or token, e.g. `"https://x.larksuite.com/base/<token>?table=..."`. Empty = Base messages stay ordinary DMs. |
| `filters.lark_group_only_mention` | `true`: only group messages that @ you. Default `false`: all messages. |
| `filters.lark_respect_mute` | `true` (default): groups you muted in Lark are not read; only a message in one that @ you still shows (see below). `false`: they are read like any other group. |

## Levels

- `notify` — appears in the list **and** raises a toast and counts on the Dock badge.
- `list` — appears in the list and counts as unread, silently.
- `off` — ignored.

A level follows the config as it is now: edit `lark_groups` (or a level under `sources`) and the items already in the list
change level at the next poll, not only the ones that arrive afterwards. Taking a group out of `lark_groups` removes its item from the list, unless the item is a mention.

A message that @ you in a group that `lark_groups` does not name still shows, as an item of its own and at the group level
(`sources.lark.group`, so it notifies when that is `notify`). Those groups are not read one by one: a second, single search
over every group (`--is-at-me`) finds the mentions, so a quiet group is found as well as a busy one. A group you muted stays out
when `lark_respect_mute` is on, except for a message that @ you: that shows the same way, as a mention. This takes a second
list of your chats (to tell which ones are muted) and, when you have muted groups, one more search per poll.

## Behaviour you should know

- **The first poll after every start is silent.** Whatever is already pending when herdr-app (or the mod) starts becomes
  the baseline, so you do not get a toast burst. Only things that arrive afterwards notify.
- **At most 5 toasts per source per poll**; the rest are folded into one "+N more" toast.
- **At most 20 Lark groups are read in full.** Mentions are searched in all of them at once. With `["*"]` the 20 most recently active ones; with names, the first 20 of them.
  A warning in the footer says when groups were left out.
- **A failing source backs off** (1, 2, 4, then 8 poll intervals) and shows its error in the footer; the others keep working.
  Items already fetched stay in the list.
- **GitLab items follow GitLab:** when a todo is done in GitLab it disappears from the list. Lark items accumulate per
  conversation and stay until you press *Done*.
- **Snooze** hides an item for an hour; it comes back unread, without a toast.
- Only one copy of the mod polls at a time (a heartbeat lock in shared state).

## Message menu

`item_menu` lets another mod act on one message of the popup. Set it to the folder name of a mod under
`~/.config/herdr-app/mods/`: lower case letters, digits, `-` and `_`, starting with a letter or digit, at most 64
characters, and not `inbox` itself. Every message of a Lark chat has a `⋯` menu at the top right of its bubble with the
two replies (*Reply in thread*, *Reply*) whatever this is set to. With `item_menu` set the menu gets one more entry, below a
rule, labelled by `item_menu_label`; on a message that cannot be replied to (GitLab, a Base card) it is the only
entry. Picking it opens the mod as a popup beside the icon (to its right, tops level; the window moves a tall popup up
or down, so the icon stays beside it), with these props:

| Prop | Value |
| --- | --- |
| `source` | `gitlab` or `lark` |
| `kind` | the item's kind, e.g. `group`, `dm`, `mentioned` |
| `item` | the item id |
| `url` | the item's current link, which is the newest message's, not necessarily the clicked one; or `null` |
| `message` | the clicked message: a Lark id (`om_…`) or a GitLab note id (digits); `null` for anything else, such as a merge request description or a message still being sent |
| `who` | the sender's name, up to 60 characters; `"You"` for your own messages, `""` when unknown |
| `time` | the message time in ms since the epoch, or `null` |

No message text, title, picture or file name is passed: the other mod reads what it needs itself, the same way this one
does. Left empty, the menu has only the two replies. The mod you name is yours to write; this one does nothing else with it.

## Lark Base

A Base sends its automation messages as DMs from a bot named exactly like the Base. List the Bases you care about in
`filters.lark_bases`; the mod looks up each Base's name (`lark-cli base +base-get`, once per run) and turns that bot's
DMs into one `Lark Base` item per conversation, at the level `sources.lark.base`. *Open* goes straight to the record.
A Base that cannot be read (wrong token, no access) shows a warning in the footer instead of failing the whole source.

Back to the [README](../README.md).

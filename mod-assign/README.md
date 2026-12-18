# mod-assign

A herdr-app mod that sends a message from the [Inbox](../mod-inbox/README.md) to an agent. The inbox popup opens it from
the last entry of a message's `⋯` menu (`item_menu` and `item_menu_label` in `~/.config/herdr-app/inbox/config.json`).

One screen: a prompt that starts with the link of the message, the agents it can go to (running ones first, free before
busy, then new ones; with a search), and a button that names where it goes. The prompt is sent exactly as written: no
skill or command name is known to this mod. Only the link is in it at first, never the message text. Escape closes it.

## Install

```sh
mkdir -p ~/.config/herdr-app/mods/inbox-assign
cp -R mod/. ~/.config/herdr-app/mods/inbox-assign/   # the app keeps its own jsconfig.json and typings there
```

Then name it in the inbox config (`~/.config/herdr-app/inbox/config.json`):

```json
{ "item_menu": "inbox-assign", "item_menu_label": "Assign to agent…" }
```

## Settings

`~/.config/herdr-app/inbox-assign/config.json`, read each time the popup opens:

| Key | Meaning |
| --- | --- |
| `folder` | Where a new agent starts. `~` is your home folder. Default: home. Example: `{ "folder": "~/projects" }`. |

## Development

Source in `mod/`, tests with `npm test` (plain `node --test`, no dependencies). `mod/shell.js` is a copy of
`../mod-inbox/mod/shell.js`.

Not verified live: Escape and Cmd+Enter (handled on the wrapper, which the text boxes may swallow first), a send to an
agent that is working, and whether a new agent starts in a missing folder.

## License

MIT, see [LICENSE](../LICENSE).

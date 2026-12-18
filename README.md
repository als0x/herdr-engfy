<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="mod-inbox/assets/readme/wordmark-dark.svg">
    <img src="mod-inbox/assets/readme/wordmark-light.svg" alt="herdr-engfy" width="220">
  </picture>
</p>

<p align="center">
  <b>Mods for herdr-app that bring your GitLab and Lark work into a side column of the window, and hand it to an agent.</b>
</p>

<p align="center">
  <a href="mod-inbox/README.md">mod-inbox</a> ·
  <a href="mod-assign/README.md">mod-assign</a> ·
  <a href="LICENSE">License</a>
</p>

---

| Folder | What it is |
| --- | --- |
| [`mod-inbox`](mod-inbox/README.md) | The Inbox: GitLab todos and Lark messages in one list in a side column that folds to a rail, with a search box and a popup to read the whole thread (a merge request also shows its diff and pipeline) and reply from it. |
| [`mod-assign`](mod-assign/README.md) | A small popup the Inbox opens from a message's `⋯` menu, to send that message's link to an agent that is already running or to a new one. Optional. |

Each folder is a self-contained mod: its own source in `mod/`, its own tests (`npm test`, plain `node --test`, no
dependencies and no build step) and its own README with the install steps. They are separate herdr-app mods; the Inbox
only knows the other one by the name you put in its config (`item_menu`).

## Install

```sh
git clone https://github.com/als0x/herdr-engfy.git
cd herdr-engfy/mod-inbox
bash scripts/install.sh      # the Inbox; its README has the prerequisites and the first run
```

`mod-assign` is copied into herdr-app by hand; its README shows the two commands.

## License

MIT, see [LICENSE](LICENSE).

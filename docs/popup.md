# The popup, speed and replies

Clicking an item opens a popup (a dialog over the window; Esc, Close or a click outside closes it, except while a reply
box is shown: then only Esc and the buttons close it) and marks the item read.
It shows the full text, read live when the popup opens: the whole discussion for GitLab and up to 20 recent messages for
Lark, oldest first, with your own messages shown as "You". Buttons: *Open* (the link; for Lark Base the record),
*Go to space* (GitLab, when a space folder matches the project), *Done*, *Snooze 1h*, *Close*.

## What is stored, and what is not

herdr's `shared.json` is readable by every installed mod and is world-readable on disk, so message bodies are not kept
there. The inbox state holds only the list: a title (at most 120 characters, a cut of the latest message), the meta
line, the link, ids and counts. For GitLab it also holds a reference to the discussion (project, MR or issue number, and the id of the comment that
made the todo, if any).
Everything else lives in the popup's memory and goes away when it closes. If the live load fails the popup shows the
error and nothing else, because there is no stored copy to fall back to. State saved by an older version is cleaned of
`lines` and `detail` when it is loaded.

## What the popup shows

- **GitLab:** the whole discussion, laid out like a Lark thread: the MR or issue itself on top (its author and
  description), a "N comments" rule, then its comments oldest first, indented behind a rail; a reply inside a comment
  (GitLab discussions) sits one level further in under the comment it answers. System notes ("added 1
  commit", label changes) are left out and so are empty comments (those that are only an HTML comment). The comment
  that made the todo has a yellow ring and the list opens scrolled to it; for a todo with no comment (assigned, review
  requested, pipeline failed) the MR or issue itself has the ring. Two `glab api` calls run side by side: the MR or issue
  (`projects/:id/<merge_requests|issues>/:iid`) and all its discussions (`…/discussions`, every page). About 20
  entries are shown: the MR or issue and the newest discussions that fit in 19 comments (replies included, a
  discussion is never cut in half), plus the trigger's discussion when it is older. Each text is rendered as markdown (headings, bold/italic,
  code, lists, quotes, links; raw HTML tags show as literal text and images are not drawn), at most 3000 characters.
  Links open in the browser (http/https only). Text is selectable. If the MR or issue cannot be read the comments still
  show; if the comments cannot be read the popup shows the error.
- **Lark, a message in a thread:** only that thread, like Slack: the message the thread started from on top, a
  "N replies" rule, then the replies indented behind a rail, newest 30 replies read, at most 20 shown. Everything is
  left-aligned, yours included ("You"). The message that made the item has a yellow ring and the list opens scrolled to
  it. The thread is the one the item's stored link points at (`lark-cli im +threads-messages-list`, which lists only the
  replies). The starting message comes from `root_id`, which only the raw API gives (`lark-cli api GET
  /open-apis/im/v1/messages/<id>`, then `+messages-mget`); if that lookup fails the replies still show. The poller
  stores only the id of the newest message (without it, the newest message from someone else is marked).
- **Lark, anything else** (a group message outside a thread, a DM, a Base): the last 20 messages of the chat as bubbles,
  others on the left with an initial avatar, yours on the right; the message that made the item has the ring.
  A group message outside a thread says "Not a thread" under the list.
- **Lark, in both:** text keeps its line breaks, up to 4000 characters per message. Bot cards show as a card: a coloured
  edge, the card's title and its body rendered as markdown (lark-cli exposes a card only as markdown, so buttons and
  columns are not there).
- **Pictures** (also those inside a rich-text post) show as a "Picture" box with a *Show* button. Only that click
  downloads the picture (`lark-cli im +messages-resources-download`) into `~/.config/herdr-app/inbox/img/` (mode 700,
  the UI only draws files under the app folder). The file gets the extension its content has (`.jpg` for a JPEG). The folder is emptied when the popup closes and when the mod starts.
  While the popup is open the file is on disk. Videos, audio and files are only named; use *Open*.

## Speed

herdr-app started from the Dock has no `node` on its PATH, so commands run through `/bin/zsh -lic`, which costs about
1.2 s per call just to start the shell. `lark-cli` is a node script, so the mod finds `node` and `lark-cli` once through
the shell and then runs `node <lark-cli> …` directly (`withDirectLark` in `mod/shell.js`); if that ever fails it falls
back to the shell. `glab` still goes through the shell (it needs the token from the shell environment).

A thread takes three calls: the replies (`+threads-messages-list`), the id of the message it started from (raw API,
`root_id`) and that message (`+messages-mget --no-reactions`). The first two start together and the third as soon as the
id is known. The popup shows the whole thread in one go, about 1.1 s in a bare environment: showing the replies first
and the starting message later made the popup change twice, and the second time pushed everything down. Each
popup writes how long its steps took (names and milliseconds only) to `inbox.trace` in `shared.json`.

## Links in messages

A Lark message that contains a web address (`https://…`) or a Markdown link shows it clickable; a click opens it in the
browser. Only `http` and `https` are linked, the rest of the text is escaped, and the text stays selectable. Your own
message with a link gets the plain bubble with an accent outline instead of the solid accent one, because a link would
not show on the accent colour. GitLab comments and bot cards were already rendered as Markdown, so
their links worked.

## Emoji

Lark writes its emoji in text as Chinese names in brackets (`[笑哭]`). The mod shows the common ones as emoji (😂), in the
list and in the popup, and a code it does not know as `[emoji]`. A Markdown link whose text is Chinese is left alone.
The table is in `mod/text.js`.

## While it loads

A turning spinner with what is being loaded, and three message-shaped placeholders that pulse, show until the first
messages arrive, and the conversation then appears at once, scrolled to the newest message. A message you just sent shows a spinner and "sending…" until Lark confirms it. The
animation runs natively (`frames` and `loop` of the UI kit), so it costs no render per frame.

## Code blocks

A Lark message with a code block (```` ```PLAIN_TEXT … ``` ````) shows the code on its own darker patch in a monospace
font, one row per line with its indentation, and the prose around it as before (links still clickable). The fence lines
and the language label are not shown. A block that never closes takes the rest of the message. Inline `backticks` stay in
the prose. In the one-line list and the toast the code is shown as its text, without the fences or the label.

## Lark Base cards, and Markdown in titles

Lark's Base cards are written in Chinese. The mod shows their three kinds in English, in the list and in the popup:
a mention (`评论提及`, "… mentioned you in a comment on …"), a new comment (`新增评论`, "… commented on …") and a new
reply (`新增回复`, "… replied to a comment on …"; Lark sometimes has no name for the author, then it says "Someone"). The
card titles become "Comment mention", "New comment" and "New reply", and the two buttons at the bottom become
"Reply" and "View comment" (links in the popup, left out of the one-line title).

The "Tasks Assistant" bot (Lark Tasks) writes three more: a comment on a task ("… commented on <task>: …"), a reply
("… replied to <name>'s comment on <task>: …") and being added as a follower ("… added you as a follower: <task>"). The
placeholders `[图片]`, `[文件]`, `[视频]` and `[语音]` are shown as `[picture]`, `[file]`, `[video]` and `[voice]`. A title
stored before these translations existed is translated when it is loaded. Any other Chinese text in a card is shown as
it is.

A title in the list, the popup header and a toast shows Markdown as plain words: `**bold**`, `_italic_`, `~~strike~~`,
backticks, headings, quote marks and backslash escapes are dropped, a link shows its words and a picture shows
"[picture]". What is inside code is kept, and arithmetic, `snake_case` and file globs such as `*.json` are left alone.

## Merge requests: Conversation, Changes, Pipeline

A merge request has three tabs under its title. **Conversation** is the discussion shown as for any other item, with one
line above it about the pipeline ("Pipeline passed", pressing it opens the Pipeline tab). A comment that was made on a
line of the diff carries a chip `↳ file:line`; pressing it opens that row in Changes and marks it. A comment on code that
has changed since (an older commit) or that is not in the shown diff says so on its chip and does nothing.

**Changes** lists the files on the left (kind, name, `+added −removed`) and the diff of the selected one on the right,
with two line-number columns, added and removed lines tinted, and the comments under the row they were made on. Up to 30
files are loaded; a file that is too large, generated or without text changes says so instead of showing rows, and a file
shows its first 300 rows at once with "Show 300 more rows". Anything beyond is one press away on GitLab.

**Pipeline** shows the pipeline of the merge request: its status, branch, commit and duration, then its stages with each
job's status and duration (a trigger job shows as "triggers a pipeline"; a failed job that is allowed to fail shows as
"failed (allowed)"). Pressing a job shows the last 12 lines of its log, with "Full log on GitLab" for the rest. The first
failed job opens by itself, once. While a pipeline is still running and the tab is shown, it refreshes every 10 s (and
stops when the pipeline finishes, after 30 minutes, or when the tab is left).

Changes and Pipeline are read from GitLab when their tab is first opened and are never stored: they live in the memory
of the popup and are dropped with it. Nothing on these tabs writes to GitLab: there is no retry, cancel, approve or merge.
Issues keep the single-screen popup.

## Size, and enlarging a picture

The popup is 55% of the window wide and 82% (with a reply box) or 60% high; a merge request opens wider (80% × 85%) for
all its tabs, because a popup cannot change size once it is open. Clicking a picture that has been shown opens
it in a second dialog (70% × 85% of the window) over the popup; click it, press Close or Esc to dismiss. The file stays
until the popup itself closes.

## Replying (the only thing that writes)

Groups and DMs whose messages could be loaded, and Lark Base items with a record link, get a box under
the conversation. It appears once the history is loaded: only then is the message being replied to known. Press Enter or click the enter icon to send; there is
no confirmation, and what is sent cannot be quietly taken back. Text only. The box says what it replies to ("Replying to
Rina: …"): that target is fixed when the popup opens, so a newer message arriving while you type does not steal the
reply. To reply to another message, open the `⋯` menu at the top right of its bubble and pick *Reply in thread* or *Reply*:
that message becomes the target (it gets a "↩ reply target" mark, and the line above the box gets a ✕ that goes back to
the latest message), the thread box is set to match and the box takes the keyboard. The menu is only there for Lark chat
messages that have an id (not for one still being sent, a Base card or GitLab); with `item_menu` set it also holds one more
entry, below a rule, that opens that mod (see [Message menu](configuration.md#message-menu)). A retry of the same draft carries an idempotency key, so a timeout cannot post it twice (a Base comment has no
such key: check the record before retrying after an error).

| Item | What is sent | Command |
|---|---|---|
| DM, group | a reply to the latest message that is not yours | `lark-cli im +messages-reply --message-id … --msg-type text --content '{"text":…}'` |
| DM or group, in a thread | same, with the *Reply in thread* box ticked (or picked from the message's menu) | adds `--reply-in-thread` |
| DM or group, a chosen message | the same, to the message picked from its `⋯` menu | `--message-id` is that message, not the latest |
| Lark Base | a comment on the record the card is about | `lark-cli drive +add-comment --type bitable --block-id <table>!<record>!<view>` |

For a Base comment the table and record come from the card's record link (`lark-cli base +url-resolve`) and the view is
the table's first view (`lark-cli base +view-list`). There is no "also send to the group": `lark-cli` has no such option.
Sending does not wait for Lark: Enter shows your message at once, marked "sending…", and empties the box; you can
send the next one straight away. When Lark answers the mark goes away. If a send fails the message is taken back out,
your text returns to the box (if the box is empty) and the error shows under it; sending the same text again reuses
the idempotency key.

## Mentioning people

Type `@` and some letters in the reply box: a list of matching people appears above the box. Pick one with a click, or
with the arrow keys and Enter or Tab (Esc closes the list). The name becomes a chip in the box and a space is added after
it. When the message is sent the chip is an `<at user_id="ou_…">Name</at>` tag, so the person is really mentioned.

- **A group or a DM:** the people are the members of that chat, loaded when you type the first `@` (every page, cached
  while the popup is open). Names with a word that starts with what you typed come first. You are not in the list.
- **A Base record comment:** a record has no chat, so the people are searched in Lark (`contact +search-user`) for the words
  you typed, from 2 letters on. The comment is sent as an element list with a `mention_user` part for each chip.
- An `@` inside a word or an address (`a@b.com`) or right after a line break does not open the list.
- If a send fails, the text comes back into the box with its chips.

## Attaching files

The paperclip at the left of the box opens the macOS file dialog (several files at once); files can also be dropped on
the popup. Each file shows as a chip under the box, with a ✕ to take it out. At most 5.

- Lark takes one file per message, so a reply is sent as the text first and then one message per file: a picture
  (`png jpg jpeg gif webp bmp ico tiff heic`) as an image, anything else as a file. Every message of the reply is a
  reply to the same message, in the thread if "Reply in thread" is ticked. The messages after the first carry the same
  idempotency key with a number, so a retry cannot post twice.
- `lark-cli` takes a local file only as a path relative to its working directory, so each file is sent from its own folder.
- Your line in the popup shows the text and one `📎 name` line per file, as "sending…" until Lark confirms.
- If the text goes out and a file fails, the line of what did go out stays, the error shows, and only the files that
  were not sent come back under the box.
- A Base record comment cannot carry a file: the paperclip is not shown there. Lark's own size limits apply, and its
  error is shown as it is. There is no paste of a picture from the clipboard: a mod can only read text from it.

## Palette commands

`Inbox: open next unread` (opens its preview), `Inbox: mark all read`, `Inbox: snooze 1h` (first unread item) and `Inbox: sync now`.
They need a shown copy of the mod, which the sidebar block provides.

Back to the [README](../README.md).

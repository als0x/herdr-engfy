# Herdr Inbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mod herdr-app yang mem-poll GitLab dan Lark tiap 30–60 detik dan menampilkannya sebagai panel Inbox di sidebar, dengan notifikasi native, badge Dock, dan config file.

**Architecture:** Logika murni (config, level, normalisasi, store, siklus polling, kunci polling, teks) ada di modul ES tanpa `import "herdr"` sehingga diuji dengan `node --test`. Hanya `main.js` dan `ui.js` menyentuh API herdr dan gpui-kit; keduanya diverifikasi dengan `herdr-app check`, tampilan nyata, dan `herdr-app shot`. Panel ditempel sebagai blok di layout pribadi `main-inbox` (clone `main`, keputusan pemilik). Polling lewat `cx.timer.every`; state disimpan lewat `setShared`. Hasil fetch **diterapkan ke state yang sedang berlaku saat fetch selesai**, bukan ke salinan lama.

**Tech Stack:** JavaScript ES modules (tanpa build, tanpa TypeScript), `node --test`, herdr-app mod API (`herdr`, `gpui-kit`, `gpui-base`), `glab`, `lark-cli`.

**Spec:** `docs/superpowers/specs/2026-12-16-herdr-inbox-design.md`

## Global Constraints

- Bahasa: JavaScript biasa, ES module; tanpa langkah build.
- Polling: `interval_seconds` default **45**, dijepit minimal **15**; detak `cx.timer.every(5000, ...)`; berhenti saat `window()?.visible` false.
- Tingkat item: `"notify"` | `"list"` | `"off"`. Sumber yang semua tingkatnya `off` **tidak dipanggil sama sekali**.
- `filters.lark_groups`: `["*"]` semua grup yang diikuti; `["backend"]` hanya itu yang `notify`; `[]` semua grup `list`. Nama dicocokkan persis, huruf besar-kecil diabaikan, nama kembar keduanya ikut. Grup di luar daftar tetap masuk sebagai `list`.
- `filters.lark_group_only_mention` default **false**. Pesan sendiri selalu dibuang. Satu item per grup dengan hitungan; id item = id grup. Maksimal **20** grup di-fetch per putaran; grup bernama di `lark_groups` diutamakan.
- GitLab: `glab api todos` (pending, `--paginate`) dengan `--hostname` dari `gitlab.host`; `action_name` tak dikenal → level `list`.
- Sinkron pertama setelah mod menyala = baseline per sumber: tanpa notifikasi (baseline **tidak** disimpan lintas restart; `lastOk` dan item disimpan). Maksimal **5** notifikasi per siklus per sumber; lebihnya diringkas jadi satu notifikasi.
- Item di-Done lokal tetap tersembunyi (by id) sampai hilang dari GitLab. Maksimal **500** item per sumber di state.
- Tidak menyimpan token. Mod di `~/.config/herdr-app/mods/inbox/`; config di `mods/inbox/config.json`. File config tidak ada/rusak → default + peringatan di footer.
- Jangan menulis file di dalam folder mod saat runtime (menyimpan file di sana me-reload mod). State pakai `setShared`.
- `exec` hanya di dalam `cx.spawn`; jangan simpan `cx`; jaga efek samping dengan `checking()`.
- Commit tanpa trailer `Co-Authored-By`. Review rencana dan kode memakai model Opus.

## Review Focus

- Output CLI rusak (bukan JSON, HTML error, prompt login, exit ≠ 0, timeout): satu sumber gagal, sumber lain dan UI tetap jalan, footer menampilkan error, sumber gagal di-backoff (Task 3, 5).
- Sinkron pertama dan notifikasi massal (ratusan todo, ribuan pesan, atau jenis item yang baru dinyalakan di config): nol notifikasi saat baseline, maksimal 5 sesudahnya, `since` pertama tidak pernah 0 (Task 4, 5).
- Laptop tidur lalu bangun: `since` = waktu **mulai** siklus sukses terakhir, pesan yang tumpang-tindih tidak dihitung dua kali (dedupe `msgIds`), snooze yang kedaluwarsa saat tidur muncul tanpa notifikasi (Task 4, 5).
- Judul sangat panjang, emoji, huruf non-Latin, newline di pesan Lark: dipotong tanpa merusak layout (Task 6).
- Config bertipe salah (`"45"`, negatif, `null`, `[]`, `{"sources": []}`, JSON valid yang bukan objek): default + peringatan, tidak crash (Task 1).

## File Structure

```
herdr-inbox/
  package.json              {"type":"module"}, script "test": "node --test test/"
  mod/                      disalin ke ~/.config/herdr-app/mods/inbox/
    mod.json                {"place":"none","palette":[...]}
    main.js                 View: init, timer, render, wiring notify/badge/commands
    ui.js                   render helper gpui-kit
    config.js               parseConfig, DEFAULTS
    levels.js               gitlabLevel, larkLevel, allowProject
    gitlab.js               parseTodos, fetchTodos
    lark.js                 DM, grup, approval: parse + fetch + resolveGroups + fetchSelfId
    store.js                state, applySnapshot, applyDelta, aksi, selector, collapseBurst
    poll.js                 runCycle, applyResults
    lock.js                 tryAcquire
    text.js                 cleanText
    spaces.js               matchSpace
    devsource.js            sumber palsu untuk verifikasi manual (dihapus di Task 11)
  test/*.test.js, test/fixtures/*.json
  scripts/install.sh        rsync mod/ -> ~/.config/herdr-app/mods/inbox/
```

Tipe bersama (JSDoc di `store.js`):

```
SourceKey = "gitlab" | "lark-dm" | "lark-group" | "lark-approval"   // gitlab, lark-approval = snapshot; lark-dm, lark-group = delta
Item  = { id, source: "gitlab"|"lark", kind, title, meta, url: string|null, time: number(ms), level: "notify"|"list", count?: number, msgIds?: string[], project?: string|null }
State = { items: Record<id, Item & {key: SourceKey, read:boolean, done:boolean, snoozeUntil:number}>,
          lastOk: Record<SourceKey, number>, baseline: Record<SourceKey, boolean>, backoff: Record<SourceKey, {fails:number, skipUntil:number}> }
SourceDef    = { key: SourceKey, mode: "snapshot"|"delta", enabled(config): boolean, fetch(since: number): Promise<{items: Item[], error?: string, warnings?: string[]}> }
SourceResult = { key: SourceKey, mode, items: Item[], error?: string, warnings: string[] }
```

---

### Task 0: Spike — penempelan sidebar, timer, persistensi (gerbang go/no-go)

**Files:** Create `spike/mod/main.js`, `spike/mod/mod.json`, `docs/spike-results.md`

**Interfaces:** Produces: jawaban tertulis di `docs/spike-results.md` yang dipakai Task 7.

- [ ] **Step 1:** `git init` di `herdr-inbox/`. Buat mod `spike` (`mod.json` `{"place":"left","size":240}`) yang menampilkan hitungan detak dan `window()?.visible`, dengan `cx.timer.every(5000, ...)` yang menaikkan hitungan, memanggil `exec("echo", ["ok"])` di `cx.spawn`, dan menulis `setShared("spike.ticks", n)`.
- [ ] **Step 2:** Salin ke `~/.config/herdr-app/mods/spike/`, jalankan `herdr-app check ~/.config/herdr-app/mods/spike` (harus lulus), lalu amati jendela.
- [ ] **Step 3:** Catat di `docs/spike-results.md`: (1) apakah panel muncul di layout `main` bawaan tanpa clone; (2) apakah hitungan tetap naik saat panel tersembunyi dan berhenti saat jendela diminimalkan; (3) apakah panel dan `shared` bertahan setelah restart herdr-app; (4) apakah dua salinan mod (dua jendela/layout) berdetak bersamaan; (5) apakah `cx.timer.every` memanggil callback saat callback sebelumnya belum selesai.
- [ ] **Step 4:** Hapus `~/.config/herdr-app/mods/spike/`. **Gerbang:** jika (1) gagal, berhenti dan tanyakan ke pemilik (cadangan: clone layout `main` atau overlay); jika (2) gagal, tulis mode turun ("sync now" saja) sebelum lanjut.
- [ ] **Step 5: Commit** `git add spike docs && git commit -m "spike: sidebar docking and timer behaviour"`

### Task 1: Scaffold dan config

**Files:** Create `package.json`, `mod/config.js`, `test/config.test.js`

**Interfaces:** Produces: `DEFAULTS: Config`; `parseConfig(text: string | null): { config: Config, warnings: string[] }`. Tidak pernah melempar.

- [ ] **Step 1:** Buat `package.json` dengan `"type": "module"` dan script `test`.
- [ ] **Step 2: Tes gagal** di `test/config.test.js`:
  - `null` → `config` sama dengan `DEFAULTS` dan satu peringatan berisi "tidak ada".
  - `{"interval_seconds": 5}` → `15`; `"45"`, `-3`, `null` → 45 dan satu peringatan tiap kasus.
  - teks bukan JSON → `DEFAULTS` + peringatan berisi "config".
  - JSON valid bukan objek (`null`, `[]`, `45`, `"x"`) → `DEFAULTS` + peringatan.
  - `{"sources": []}` dan `{"filters": null}` → bagian itu default + peringatan.
  - `{"sources":{"gitlab":{"mentioned":"loud"}}}` → default kunci itu + peringatan.
  - `{"filters":{"lark_groups":"backend"}}` → default `["*"]` + peringatan.
  - `DEFAULTS.filters.lark_group_only_mention === false`, `DEFAULTS.interval_seconds === 45`.
- [ ] **Step 3:** `npm test` gagal. **Step 4:** implementasi `config.js` (merge dalam atas `DEFAULTS`, validasi per kunci). **Step 5:** lulus, **Commit** `"config parser"`.

### Task 2: Level dan filter

**Files:** Create `mod/levels.js`, `test/levels.test.js`

**Interfaces:** Consumes `Config`. Produces: `gitlabLevel(config, actionName: string): "notify"|"list"|"off"`; `larkLevel(config, kind: "dm"|"approval"|"group", groupName?: string): "notify"|"list"|"off"`; `allowProject(config, project: {name: string, path_with_namespace: string} | null): boolean`.

- [ ] **Step 1: Tes gagal:** `gitlabLevel(DEFAULTS,"review_requested")==="notify"`; `"mentioned"→"list"`; `"directly_addressed"`(tak dikenal)`→"list"`; `larkLevel(c,"group","backend")` dengan `lark_groups:["backend"]` → `"notify"`, `"random"` → `"list"`; `["*"]` → `"notify"` untuk grup mana pun; `[]` → `"list"`; `sources.lark.group="off"` → `"off"`; `="list"` → `"list"`; `"Backend"` cocok `"backend"`; `larkLevel(c,"dm")` tak terpengaruh `lark_groups`; `allowProject` daftar kosong → true (juga untuk `null`), dengan `["billing-api"]` cocok nama atau `path_with_namespace` dan `null` → false.
- [ ] **Step 2–4:** gagal → implementasi → lulus. **Step 5: Commit** `"levels and filters"`.

### Task 3: Sumber GitLab

**Files:** Create `mod/gitlab.js`, `test/gitlab.test.js`, `test/fixtures/todos.json`

**Interfaces:** Consumes `gitlabLevel`, `allowProject`. Produces: `parseTodos(todos: object[], config): Item[]` (id `gl:<todo.id>`, `kind`=`action_name`, `url`=`target_url`, `time`=`Date.parse(created_at)`, `project`=`todo.project?.path_with_namespace ?? null`, item ber-level `off` dibuang); `fetchTodos(exec, config): Promise<{items: Item[], error?: string}>` memanggil `exec("glab", ["api","todos?state=pending","--paginate","--hostname",host])`; `gitlabSource(exec, config): SourceDef` dengan `mode:"snapshot"`, `enabled` = ada jenis GitLab yang bukan `off`.

- [ ] **Step 1:** Fixture `todos.json`: 5 todo (review_requested, build_failed, mentioned, `action_name` asing, satu dengan `project: null` seperti todo grup/epic). Komentar: bentuk belum diverifikasi terhadap host nyata.
- [ ] **Step 2: Tes gagal:** `parseTodos` → level `notify, notify, list, list, list`; todo `project:null` tidak melempar; project di luar `gitlab_projects` dibuang; `fetchTodos` dengan `exec` palsu: stdout fixture → 5 item; stdout `[...][...]` (dua array bersambung, bentuk keluaran `--paginate`) → gabungan; `code:1` → `error` berisi stderr; stdout `"<html>"` → `error` berisi "bukan JSON"; `exec` melempar → `error`; `enabled` false bila semua `sources.gitlab.*` = `off`.
- [ ] **Step 3–5:** gagal → implementasi → lulus → **Commit** `"gitlab source"`.

### Task 4: Store dan state

**Files:** Create `mod/store.js`, `test/store.test.js`

**Interfaces:** Produces (semua fungsi murni, mengembalikan `State` baru): `emptyState()`; `loadState(saved: unknown): State` (baseline di-reset false, data rusak → `emptyState()`); `applySnapshot(state, key, items, now): {state, toNotify: Item[]}` (daftar lengkap: item yang tak ada lagi dibuang, termasuk yang `done`); `applyDelta(state, key, items, now): {state, toNotify}` (item hanya ditambah/diperbarui, `msgIds` baru ditambahkan ke yang ada dan `count` = jumlah `msgIds` unik, `read=false` bila ada pesan baru; tidak pernah menghapus item); `collapseBurst(items: Item[], max=5): {list: Item[], summary: {count: number, source: string} | null}`; `markRead(state,id)`, `markAllRead(state)`, `markDone(state,id)`, `snooze(state,id,untilMs)`; `selectItems(state, filter: "all"|"gitlab"|"lark"|"needs", now): Item[]` (urut `time` menurun; tanpa `done` dan tanpa `snoozeUntil > now`); `unreadCount(state, now): number`.

- [ ] **Step 1: Tes gagal:**
  - apply pertama sebuah `key` (baseline false) → `toNotify` kosong dan `baseline[key]` jadi true walau 500 item `notify`; maksimal 500 item per sumber tersimpan (yang terlama dibuang).
  - apply kedua dengan item baru `notify` → hanya itu di `toNotify`; item `list` baru tidak; item lama tidak.
  - `applySnapshot` dengan hasil kosong → item sumber itu hilang; `applyDelta` dengan hasil kosong → item tetap ada.
  - `applyDelta` poll 1 `msgIds:[a,b]`, poll 2 `msgIds:[b,c,d]` → `count 4`, `read=false`, notifikasi sekali di poll 2 bila level `notify`.
  - item `done` yang masih ada di poll tidak muncul di `selectItems`, tidak di `toNotify`.
  - snooze: `snooze(id, t)`, lalu `applyDelta/applySnapshot` dengan item itu pada `now >= t` → `selectItems` memuatnya dengan `read=false` dan `toNotify` kosong.
  - `unreadCount` mengabaikan `done` dan snoozed; filter `needs` hanya `level==="notify"`.
  - `collapseBurst` dengan 8 item → `list` 5 dan `summary.count` 3; dengan 3 item → `summary` null.
  - `loadState({junk:true})` → `emptyState()`; `loadState` hasil serialisasi state berisi `baseline` true → semua baseline false.
- [ ] **Step 2–4:** gagal → implementasi → lulus. **Step 5: Commit** `"store"`.

### Task 5: Siklus polling, kunci, backoff

**Files:** Create `mod/poll.js`, `mod/lock.js`, `test/poll.test.js`, `test/lock.test.js`

**Interfaces:** Consumes `SourceDef`, `applySnapshot`, `applyDelta`, `collapseBurst`. Produces:
- `runCycle(deps: {sources: SourceDef[], config: Config, state: State, now: number}): Promise<SourceResult[]>` — hanya sumber `enabled(config)` dan tidak sedang `backoff.skipUntil > now`; dipanggil paralel; `since` = `state.lastOk[key]` bila > 0, selain itu `now` (tidak pernah 0); fetch yang melempar jadi `error`.
- `applyResults(state: State, results: SourceResult[], startedAt: number, intervalMs: number): {state: State, toNotify: Item[], summary: {count:number, source:string}|null, warnings: string[], errors: Record<SourceKey,string>}` — memakai `applySnapshot`/`applyDelta` sesuai `mode` pada **state yang diberikan** (state terkini); sukses → `lastOk[key] = startedAt`, `backoff` dihapus; gagal → state sumber itu tak berubah, `backoff[key] = {fails+1, skipUntil: startedAt + min(2^fails, 8) * intervalMs}`; `toNotify` dibatasi `collapseBurst(…, 5)` per sumber.
- `tryAcquire(lock: {owner: string, at: number} | null, owner: string, now: number, ttlMs: number): {acquired: boolean, lock: {owner: string, at: number}}` — dipegang bila kosong, milik sendiri (heartbeat diperbarui), atau milik lain yang `now - at > ttlMs`.

- [ ] **Step 1: Tes gagal** (`poll.test.js`): sumber `enabled` false tidak dipanggil (`fetch` tidak terpanggil); `since` pertama = `now`, tidak 0; setelah sukses `since` = `lastOk` (bukan `now - interval`) walau jeda 8 jam (simulasi tidur); satu sumber `error`/melempar tidak membatalkan sumber lain dan hasilnya `error` terisi; `applyResults`: gagal tidak mengubah item sumber itu dan tidak memajukan `lastOk`; backoff 1, 2, 4, … maksimal 8 interval dan dilewati `runCycle` selama `skipUntil`; sukses menghapus backoff; **aksi pengguna saat fetch berjalan:** `markDone(state, id)` dilakukan setelah `runCycle` mulai dan sebelum `applyResults`, `applyResults` dipanggil dengan state terbaru → item tetap `done`; `warnings` dari hasil dikumpulkan; lebih dari 5 notifikasi per sumber menghasilkan `summary`.
- [ ] **Step 2: Tes gagal** (`lock.test.js`): kosong → acquired; milik sendiri → acquired dan `at` maju; milik lain segar → tidak; milik lain lewat `ttlMs` → acquired.
- [ ] **Step 3–5:** gagal → implementasi → lulus → **Commit** `"poll cycle, lock, backoff"`.

### Task 6: Helper murni — teks dan pencocokan space

**Files:** Create `mod/text.js`, `mod/spaces.js`, `test/text.test.js`, `test/spaces.test.js`

**Interfaces:** Produces: `cleanText(s: string, max: number): string` (newline/tab → spasi, spasi beruntun diciutkan, dipotong per code point dengan `…` bila melebihi `max`, tidak memotong di tengah emoji); `matchSpace(project: string | null, spaces: {id: string, folder: string | null}[]): string | null` (id space yang `basename(folder)` sama persis dengan segmen terakhir `project`; heuristik, tidak ada → `null`).

- [ ] **Step 1: Tes gagal:** `cleanText("a\nb\t c",10)==="a b c"`; judul 300 karakter dengan `max 60` → panjang ≤ 60 dan berakhir `…`; `"😀".repeat(100)` dipotong tanpa karakter rusak (`[...out].every(c => c !== "�")`); teks Arab/CJK tidak berubah bila pendek; `matchSpace("grp/billing-api",[{id:"s1",folder:"/Users/x/billing-api"}])==="s1"`; `null` project → `null`; folder `null` diabaikan.
- [ ] **Step 2–4:** gagal → implementasi → lulus. **Step 5: Commit** `"text and space helpers"`.

### Task 7: Mod shell, UI, notifikasi, badge, palette

**Files:** Create `mod/mod.json`, `mod/main.js`, `mod/ui.js`, `mod/devsource.js`, `scripts/install.sh`

**Interfaces:** Consumes semua modul murni dan API `herdr`: `exec`, `readTextFile`, `appHome`, `shared`, `setShared`, `notify`, `systemNotify`, `nextSystemNotificationClick`, `setBadge`, `window`, `checking`, `nextCommand`, `run`, `spaces`, `theme`. Produces `class Inbox extends View`:
- `init(props, cx)` (kecuali `checking()`): `loadState(shared("inbox.state"))`; `cx.timer.every(5000, tick)` + satu tick segera; loop `nextCommand()` melayani `inbox.next|markAll|snooze|sync`; loop `nextSystemNotificationClick()` membuka item (tag = id item).
- `tick`: ambil kunci dengan `tryAcquire(shared("inbox.lock"), ownerId, now, 30000)` (hanya salinan pemegang kunci yang polling); baca config (`readTextFile(appHome()+"/mods/inbox/config.json")` → `parseConfig`); lewati bila `window()?.visible === false`, bila `now - lastRunStart < interval_seconds*1000` (kecuali `sync now`), atau bila `this.inFlight`. `inbox.sync` melewati jalur `tick` yang sama (satu penjaga `inFlight` untuk keduanya).
- Siklus: `results = await runCycle(...)`; lalu `applyResults(<state TERKINI>, results, startedAt, intervalMs)`; simpan dengan `setShared("inbox.state", ...)`; `notify({title, body: cleanText(...), level})` per `toNotify` (atau satu notifikasi ringkasan bila `summary`), plus `systemNotify({tag: item.id, ...})` bila `window()?.active === false`; `setBadge(unread > 0 ? String(unread) : null)`.
- `ui.js`: `renderChips`, `renderItems` (judul lewat `cleanText`), `renderFooter` ("synced Ns ago · polling N dtk", `warnings` config/login/grup, error per sumber).

- [ ] **Step 1:** `mod.json`: `{"place":"none","palette":[{"title":"Inbox: open next unread","command":"inbox.next"},{"title":"Inbox: mark all read","command":"inbox.markAll"},{"title":"Inbox: snooze 1h","command":"inbox.snooze"},{"title":"Inbox: sync now","command":"inbox.sync"}]}`.
- [ ] **Step 2:** `ui.js` mengikuti mockup di https://claude.ai/artifact/1AKWebKRnxoA45iq9MnGVQ (header + badge, chip All/GitLab/Lark/Needs me, baris yang bisa diperluas: aksi utama, Done, Snooze 1h, footer).
- [ ] **Step 3:** `devsource.js` (hanya untuk verifikasi manual): `SourceDef` palsu yang mengembalikan item dari data tertanam; aktif bila config berisi kunci tak terdokumentasi `"_dev_fake": true`. Sumber nyata GitLab dihubungkan di sini dengan `gitlabSource`.
- [ ] **Step 4:** `main.js` sesuai Interfaces. Aksi utama membuka `item.url` lewat app command pembuka URL (cari namanya dengan `herdr-app commands`, tulis di komentar); item GitLab dengan `matchSpace(item.project, spaces())` non-null mendapat aksi "Go to space" lewat `run("space.select", {id})`.
- [ ] **Step 5:** `scripts/install.sh` = `rsync -a --delete --exclude config.json mod/ ~/.config/herdr-app/mods/inbox/`, lalu (idempotent) menambahkan blok `{"id":"inbox","type":"block","content":{"mod":"inbox"},"size":{"weight":1}}` ke `children` dari `sidebar-lists` di `~/.config/herdr-app/layouts/main-inbox.json` bila belum ada (layout itu hasil `layout.clone` dari `main`, Task 0).
- [ ] **Step 6: Verifikasi:** `scripts/install.sh`, `herdr-app check ~/.config/herdr-app/mods/inbox` (lulus tanpa error), `herdr-app status` (tanpa error mod), `herdr-app shot`; dengan `_dev_fake` item muncul, klik memperluas, Done menyembunyikan, badge Dock berubah dan **kembali kosong (bukan "0") saat semua dibaca**, tombol "sync now" tidak memulai siklus kedua saat satu berjalan, aksi Done saat siklus berjalan tidak hilang.
- [ ] **Step 7: Commit** `"inbox mod shell"`.

### Task 8: Lark — DM

**Files:** Create `mod/lark.js` (bagian DM + `fetchSelfId`), `test/lark-dm.test.js`, `test/fixtures/lark-dm.json`

**Interfaces:** Produces: `fetchSelfId(exec): Promise<string>` (dicache; cari perintah `lark-cli` yang mengembalikan open_id pengguna, mis. lewat `lark-cli auth status` atau skill `lark-contact`); `parseDms(messages: object[], config, selfId: string): Item[]` (id `lk:dm:<chat_id>`, satu item per percakapan, `msgIds` = id pesan, `count` = jumlah, pesan `selfId` dibuang, level `larkLevel(config,"dm")`); `fetchDms(exec, config, since: number, selfId: string): Promise<{items: Item[], error?: string}>` dengan `lark-cli im +messages-search --chat-type p2p --start <ISO offset lokal> --as user --format json`; `larkDmSource(exec, selfId): SourceDef` `{key:"lark-dm", mode:"delta"}`, `enabled` = `sources.lark.dm !== "off"`.

- [ ] **Step 1:** Jalankan `lark-cli im +messages-search --help` dan panggilan nyata kecil; simpan keluaran (disanitasi) ke fixture dan catat bentuk nyata di komentar fixture.
- [ ] **Step 2: Tes gagal:** dua pesan satu lawan bicara → satu item `count 2` dengan dua `msgIds`; pesan `selfId` dibuang; `--start` berformat ISO dengan offset lokal dari `since`; `exec` gagal → `error`; stdout bukan JSON → `error`; `enabled` false saat `dm:"off"`.
- [ ] **Step 3–5:** gagal → implementasi → lulus → **Commit** `"lark dm source"`.

### Task 9: Lark — grup

**Files:** Modify `mod/lark.js`; Create `test/lark-groups.test.js`, `test/fixtures/lark-groups.json`

**Interfaces:** Consumes `larkLevel`. Produces: `resolveGroups(chats: {chat_id: string, name: string}[], config): {fetchIds: string[], notifyIds: string[], warnings: string[]}` (`fetchIds` ≤ 20: grup bernama di `lark_groups` lebih dulu, lalu sisanya; `notifyIds` = yang `notify`; `"*"` → semua jadi `notifyIds`; nama tak ketemu → peringatan; nama kembar → keduanya; lebih dari 20 → peringatan); `parseGroupMessages(messages: object[], chats: Map<string,string>, config, selfId): Item[]` (id `lk:grp:<chat_id>`, `msgIds`, `count`; `lark_group_only_mention` menyaring **sebelum** penggabungan; pesan sendiri dibuang; level `larkLevel(config,"group",nama)`); `fetchGroups(exec, config, since, selfId): Promise<{items, error?, warnings}>` dengan `lark-cli im +chat-list` (`--exclude-muted` bila `lark_respect_mute`; cache 10 menit) lalu `+messages-search --chat-id <fetchIds> [--is-at-me] --start <ISO>`; `larkGroupSource(exec, selfId): SourceDef` `{key:"lark-group", mode:"delta"}`, `enabled` = `sources.lark.group !== "off"`. Jika `+messages-search` tanpa `--query` tidak jalan, pakai `+chat-messages-list` per grup dan catat di komentar.

- [ ] **Step 1:** Verifikasi perintah nyata seperti Task 8 Step 1; simpan fixture.
- [ ] **Step 2: Tes gagal:** 25 grup, `lark_groups:["backend"]`, `backend` urutan ke-25 → `fetchIds` memuat `backend`, panjang 20, ada peringatan; `["*"]` 25 grup → 20 id; `["backend"]` → hanya `backend` di `notifyIds`; nama tak ada → peringatan, tidak melempar; dua grup bernama `backend` → keduanya; `only_mention:true` dengan 3 pesan (1 @mention) → `count 1`; pesan sendiri dibuang; `--is-at-me` hanya saat `only_mention`; `enabled` false saat `group:"off"`.
- [ ] **Step 3–5:** gagal → implementasi → lulus → **Commit** `"lark group source"`.

### Task 10: Lark — approval (boleh ditunda)

**Files:** Modify `mod/lark.js`; Create `test/lark-approval.test.js`, `test/fixtures/lark-approval.json`

**Interfaces:** Produces: `parseApprovals(tasks: object[], config): Item[]` (id `lk:ap:<task_id>`, level `larkLevel(config,"approval")`); `larkApprovalSource(exec): SourceDef` `{key:"lark-approval", mode:"snapshot"}`, `enabled` = `sources.lark.approval !== "off"`.

- [ ] **Step 1:** Cari perintah `lark-cli` yang mengembalikan tugas approval milik user (`lark-cli approval --help`, skill `lark-approval`). **Jika tidak ada jalur layak, tulis temuan di `docs/spike-results.md`, tandai task ditunda, lewati Step 2–5.**
- [ ] **Step 2–5:** tes gagal (daftar tugas → item; `exec` gagal → `error`; `enabled` false saat `off`) → implementasi → lulus → **Commit** `"lark approval source"`.

### Task 11: Rangkai, verifikasi nyata, dokumentasi

**Files:** Modify `mod/main.js`; Delete `mod/devsource.js`; Create `README.md`

**Interfaces:** Consumes semua `*Source` sebagai `deps.sources` di `main.js`; `fetchSelfId` dipanggil sekali per start.

- [ ] **Step 1:** Hubungkan `gitlabSource`, `larkDmSource`, `larkGroupSource`, `larkApprovalSource` di `main.js`; peringatan `resolveGroups` dan config masuk footer; hapus `devsource.js` dan kunci `_dev_fake`.
- [ ] **Step 2: Verifikasi nyata** (butuh host GitLab dan login `glab` dari pemilik): isi `gitlab.host` di `mods/inbox/config.json`, `scripts/install.sh`, pastikan sinkron pertama tanpa notifikasi, lalu picu satu kejadian nyata per sumber dan lihat item + notifikasi + badge muncul dalam satu interval; tutup lalu buka herdr-app dan pastikan tidak ada notifikasi massal dan item tidak hilang. Jika host/login belum ada, laporkan GitLab sebagai **tidak terverifikasi**.
- [ ] **Step 3:** `README.md`: install, contoh config, arti `notify`/`list`/`off`, `lark_groups`, `lark_group_only_mention`, batas 20 grup, perilaku baseline.
- [ ] **Step 4:** `npm test` semua lulus; `herdr-app check` lulus. **Commit** `"wire sources, docs"`.

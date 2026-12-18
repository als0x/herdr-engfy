# Herdr Inbox — design

Status: disetujui; penempatan final = blok sidebar di layout pribadi `main-inbox` (clone `main`), terbukti lewat spike. Konsep visual: https://claude.ai/artifact/1AKWebKRnxoA45iq9MnGVQ

## Tujuan dan alasannya

Pemilik bekerja sehari-hari di herdr-app. Notifikasi GitLab (MR, pipeline) dan Lark (DM, grup, approval) ada di tempat lain, jadi harus bolak-balik pindah tab. Herdr Inbox adalah **mod herdr-app** yang mengumpulkan semuanya di dalam jendela herdr-app: daftar di sidebar, notifikasi untuk yang butuh pemilik, dan badge jumlah belum dibaca.

## Goals

- Satu daftar Inbox (panel di sidebar herdr-app) dengan item dari GitLab dan Lark, berisi filter All / GitLab / Lark / Needs me, status baca, aksi per item (buka, Done, Snooze 1h).
- Notifikasi native hanya untuk item yang butuh pemilik; item lain masuk daftar tanpa bunyi.
- Badge jumlah belum dibaca di ikon Dock.
- Entry command palette: open next unread, mark all read, snooze 1h, sync now.
- Polling berkala 30–60 detik (default 45, minimal 15), dikonfigurasi lewat file.
- Kontrol penuh lewat config: tingkat per jenis item (`notify` / `list` / `off`), filter project GitLab, filter grup Lark.

## Non-goals

- Real-time push atau event stream. Delay sampai satu interval polling sudah diterima pemilik.
- Menulis balik ke GitLab atau Lark. Done dan Snooze hanya status lokal di mod (keputusan builder-check, bisa diubah).
- Membalas pesan Lark dari dalam herdr-app. Aksi "buka" membuka Lark atau URL.
- Mengubah source herdr-app atau herdr-core.
- Menyunting layout bawaan herdr. Panel ditempel lewat `place` di `mod.json`; clone layout `main` hanya jadi cadangan bila penempelan tidak jalan, dan itu butuh persetujuan pemilik.
- UI Settings untuk mod. Config diedit sebagai file.

## Anti-goals (dianggap gagal walau jalan)

- Inbox banjir: tiap pesan grup jadi item sendiri, atau item lama memicu notifikasi saat mod baru dinyalakan.
- Menyimpan token GitLab atau Lark di mod. Autentikasi harus tetap milik `glab` dan `lark-cli`.
- Proses yang tertinggal di luar mod, atau panggilan API yang terlalu rapat sampai kena rate limit.
- Notifikasi dobel untuk kejadian yang sama.

## Constraints (hasil riset, `defaults/herdr.d.ts` dan `defaults/AGENTS.md` di herdr-app)

- Bahasa: JavaScript biasa (`main.js` + `mod.json` di folder mod), tanpa langkah build; `herdr.d.ts` dan `gpui-kit.d.ts` hanya acuan tipe (bisa lewat JSDoc). TypeScript tidak dipakai kecuali ternyata ada jalur build yang didukung.
- Mod adalah JavaScript gpui-kit: tanpa DOM, tanpa Node API, tanpa `setTimeout`. Mod tidak di-sandbox. Hot reload saat disimpan. Verifikasi dengan `herdr-app check <folder>`, lalu lihat di jendela dan `herdr-app shot`.
- `exec(command, args, {timeout, on, cwd})` jalan sekali dan mengembalikan seluruh output di akhir (default 30 detik, maksimal 10 menit, output maksimal 8 MiB). Tidak ada streaming. Memakai environment dan login asli pengguna.
- Timer: `cx.timer.every(ms, (cx) => ...)` (dari mod guide); tidak ada `setTimeout`/`setInterval`. Panggilan lambat lewat `exec` di dalam `cx.spawn`. **Jangan simpan `cx`**: tiap callback menerima `cx` sendiri.
- Output: `notify({title, body, level, action})` (mengikuti Settings > Alerts), `systemNotify`/`nextSystemNotificationClick` (Notification Center macOS), `setBadge(text)` (Dock).
- `window().visible` dan `window().active` tersedia. Timer mod tetap jalan saat mod tersembunyi, jadi polling dihentikan sendiri ketika `window()?.visible` false (`window()` null saat `herdr-app check`).
- State: `shared`/`setShared` (persist), `readTextFile`/`writeTextFile` (≤1 MiB, tulis atomic). `checking()` bernilai true saat `herdr-app check`: efek samping proses harus dijaga.
- Layout dan mod bawaan herdr read-only dan ditimpa tiap start. Mod pengguna ditempel lewat `mod.json` (`{"place": "left", "size": N}`): saat folder mod pertama kali dilihat, Herdr menempelkan satu salinan ke layout yang sedang tampil. Setelahnya layout yang menentukan. **Belum dites** apakah ini jalan di layout `main` bawaan tanpa clone.
- Mod boleh terdiri dari beberapa file ES module (`main.js` + `./x.js`, contoh `machine-add/herd.js`). Salinan mod hidup selama bloknya ada di layout (tampil atau tersembunyi), jadi polling tidak berhenti saat panel dilipat. Menyimpan file di folder mod me-reload semua salinan. `palette` di `mod.json` menambah entry command palette.
- Mesin pengguna: `glab` dan `lark-cli` terpasang. `glab api todos` ke host default memberi 401, jadi host GitLab kantor harus diisi di config.

## Approaches yang dipertimbangkan

1. **Bentuk integrasi.** (a) Mod herdr-app — dipilih: permukaan resmi, hot reload, tidak perlu fork. (b) Kontribusi ke source herdr-app (Rust) — ditolak: jauh lebih berat, tergantung rilis upstream.
2. **Pengambilan data.** (a) Polling 30–60 detik lewat `exec` — dipilih: sederhana, tanpa proses di luar mod, pemilik menerima delay. (b) Event stream Lark lewat `hc run --keep` + `watchFolder` — ditolak: event pesan Lark hanya untuk identitas bot (tidak menangkap DM pemilik), dan menambah proses panjang. (c) Webhook GitLab — ditolak: butuh URL publik.
3. **Config.** (a) File JSON milik mod dibaca tiap putaran — dipilih: berlaku tanpa restart, bisa memuat daftar dan filter. (b) `options` layout di Settings > Look — ditolak: hanya 2–6 pilihan tetap dan perlu clone layout. (c) Hanya command palette — ditolak sebagai satu-satunya jalur.

## Desain

### Alur

`config` → `poll loop` → `sources (gitlab, lark)` → `normalize + level` → `store (baca/done/snooze)` → `UI + notify + badge`.

Item ternormalisasi: `id` unik per sumber, `source` (gitlab|lark), `kind`, `title`, `meta`, `url`, `time`, `level` (notify|list), `projectHint` untuk lompat ke space.

### Config (`~/.config/herdr-app/mods/inbox/config.json`)

```json
{
  "interval_seconds": 45,
  "gitlab": { "host": "gitlab.example.com" },
  "sources": {
    "gitlab": { "review_requested": "notify", "build_failed": "notify", "approval_required": "notify", "mentioned": "list", "assigned": "list" },
    "lark": { "dm": "notify", "approval": "notify", "group": "notify" }
  },
  "filters": {
    "gitlab_projects": [],
    "lark_groups": ["*"],
    "lark_group_only_mention": false,
    "lark_respect_mute": true
  }
}
```

- Dibaca ulang tiap putaran. File hilang atau salah isi: pakai default dan tampilkan peringatan di footer panel.
- `interval_seconds` dijepit ke minimal 15.
- `sources.*`: `notify` = daftar + notifikasi, `list` = daftar saja, `off` = tidak diambil.
- `filters.gitlab_projects`: kosong berarti semua project; cocokkan dengan nama atau path project (pilihan gue, builder boleh menyesuaikan).
- `filters.lark_groups`: `["*"]` semua grup yang diikuti, `["backend"]` hanya grup itu yang memunculkan notifikasi, `[]` tidak ada grup yang memunculkan notifikasi. Grup lain tetap masuk daftar tanpa bunyi. Nama dicocokkan persis, huruf besar-kecil diabaikan, dengan daftar grup dari `lark-cli im +chat-list`; hasilnya disimpan sementara. Nama tidak ketemu: peringatan di footer. Nama kembar: keduanya ikut.
- Tingkat item grup: grup di `lark_groups` memakai `sources.lark.group`; grup lain `list`; jika `sources.lark.group` = `off`, tidak ada item grup; jika `list`, semua `list`. DM tidak terpengaruh filter grup.
- `lark_group_only_mention`: `false` (default) semua pesan grup diambil; `true` hanya yang @mention pemilik. Pesan pemilik sendiri selalu dibuang. `lark_respect_mute`: grup yang di-mute di Lark disembunyikan (`+chat-list --exclude-muted`).

### Sumber

- **GitLab:** satu panggilan `glab api todos` (state pending, host dari config). `action_name` dipetakan ke `kind`: `review_requested`, `build_failed`, `approval_required`, `mentioned`, `assigned`. Kunci ini dari dokumentasi GitLab, belum diverifikasi di mesin ini. Kejadian "MR saya di-approve/merged" tidak ada di Todos; di luar v1.
- **Lark:** semua dengan `--as user`. DM dan approval milik pemilik di-poll; grup lewat `+messages-search --chat-id <id,id> --start <poll terakhir>` atau, jika tidak jalan tanpa `--query`, per grup lewat `+chat-messages-list`. Pesan grup digabung: **satu item per grup dengan jumlah pesan baru**. Perintah untuk approval milik user belum dicari.

### Perilaku

- Sinkron pertama setelah mod menyala hanya membangun baseline: tidak ada notifikasi untuk item yang sudah ada.
- Item baru ber-level `notify` memicu `notify()`; bila window tidak aktif, juga `systemNotify`. Klik notifikasi membuka item atau Inbox.
- Dedupe dengan id sumber. Status baca/Done/Snooze disimpan agar bertahan setelah restart. Snooze berakhir: item muncul lagi sebagai belum dibaca, tanpa notifikasi.
- Badge Dock = jumlah belum dibaca (`setBadge`). Footer panel: "synced Ns ago", interval, peringatan config/login.
- Polling berhenti saat `window().visible` false dan lanjut saat terlihat. Gagal panggilan: tampilkan status di footer, lanjutkan putaran berikutnya dengan backoff sederhana; satu sumber gagal tidak menghentikan sumber lain.
- "Needs me" = item yang jenisnya ber-level `notify`.
- Aksi utama item: buka URL; untuk GitLab bila project cocok dengan space yang terbuka (dari repo terminal pertamanya), tawarkan lompat ke space. Jika tidak cocok, buka URL saja.

### Penempatan (keputusan pemilik: sidebar)

Inbox adalah mod dengan `main.js` (kelas `View`) dan `mod.json` `{"place": "none", "palette": [...]}`, ditempel sebagai blok ketiga di kolom `sidebar-lists` (di bawah Agents) pada layout pribadi `main-inbox`, hasil `layout.clone` dari `main`. Isi panel sama dengan mockup (header + badge, chip filter, daftar, aksi, footer). Loop polling hidup di salinan mod itu lewat `cx.timer.every`, jadi polling dan notifikasi jalan selama bloknya ada di layout.

Spike membuktikan `place: "left"` tidak menempel ke layout bawaan `main` (bahkan setelah restart), sedangkan blok di layout pribadi jalan dan timernya tetap berdetak saat blok disembunyikan. Pemilik memilih clone `main`: yang beku hanya struktur layout, mod bawaan (mis. `sheet-side`) tetap ikut update karena dipanggil lewat nama.

## Pertanyaan terbuka dan hal yang belum dites

- Apakah `place: "left"` menempelkan Inbox ke layout `main` bawaan tanpa clone, dan apakah salinannya bertahan setelah restart. Ditentukan oleh spike.
- Apakah `cx.timer.every` tetap berdetak selama bloknya tersembunyi (guide bilang ya) dan berapa interval aman untuk `exec` yang berjalan paralel.
- **Butuh jawaban pemilik:** host GitLab kantor dan apakah `glab` sudah login ke host itu. Tanpa itu integrasi GitLab dibangun dengan fixture dan tidak terverifikasi sampai pemilik menjalankannya.
- Login `glab` untuk host kantor; perintah `lark-cli` untuk pesan, approval, dan semua pesan grup; jumlah panggilan untuk `["*"]` dengan banyak grup.
- Nama command herdr-app untuk lompat ke space (lihat `herdr-app commands`).

## Keputusan tambahan dari builder-check (pilihan gue, bisa diubah)

- **Spike pertama (gerbang go/no-go):** mod kosong dengan `place: "left"` + `cx.timer.every` yang mencatat detak dan memanggil `exec`. Lulus bila (1) panel muncul di layout `main` tanpa clone, (2) timer tetap berdetak saat panel tersembunyi dan berhenti saat `window()?.visible` false, (3) tetap ada setelah restart. Gagal di (1): kembali ke pemilik untuk memilih cadangan. Bagian lain (config, normalisasi, UI) boleh dikerjakan paralel karena tidak bergantung pada spike.
- **Lark dikirim per bagian, tidak semua-atau-tidak-sama-sekali:** DM, approval, dan pesan grup adalah tiga potongan terpisah. Potongan yang ternyata tidak layak (misalnya approval) boleh ditunda tanpa menahan yang lain. GitLab dikerjakan lebih dulu karena perintahnya paling jelas.
- **Batas panggilan Lark:** paling banyak 20 grup per putaran. Jika `lark_groups` setelah di-resolve lebih dari itu, grup sisanya dilewati dan footer menampilkan peringatan. Angka 20 adalah titik awal untuk diukur saat spike.
- **Item grup Lark:** id item = id grup. Pesan baru menaikkan hitungan dan menandai item belum dibaca lagi. Notifikasi paling banyak satu per grup per putaran (diringkas, bukan per pesan), hanya bila level grup `notify`. `lark_group_only_mention: true` menyaring pesan **sebelum** digabung.
- **Todo GitLab dengan `action_name` tidak dikenal:** ditampilkan dengan level `list` dan `kind` = nama aslinya. Todo yang selesai di GitLab hilang sendiri pada polling berikutnya. Item yang di-Done lokal tetap tersembunyi berdasarkan id sampai todo itu hilang dari GitLab.

## Diserahkan ke builder

Struktur file mod, nama modul, cara menguji logika murni (config, normalisasi, level) terpisah dari UI, format penyimpanan state, besar backoff, bentuk persis notifikasi dan teks UI, serta pemilihan fixture untuk uji.

## Review

Rencana implementasi dan kode di-review dengan model Opus (agent `reviewer`, `model: opus`).

# ZCode Live Markdown

Format Markdown langsung di composer chat ZCode — seperti mengetik di ChatGPT atau
Claude. Bullet, nomor, quote, inline code, dan blok kode tampil terformat **selagi
Anda mengetik**, dan pesan yang terkirim tampil terformat di transkrip. Teks yang
dikirim ke model tetap Markdown mentah, persis seperti yang Anda ketik.

> Patch eksternal untuk ZCode 4.0.0 di macOS. **Tidak ada satu byte pun di
> `ZCode.app` yang diubah.** Proyek ini tidak berafiliasi dengan Z.ai / ZCode.

## Cara pakai

**Buka ZCode seperti biasa** — dari Dock, Spotlight, atau saat login. Tidak ada
aplikasi, ikon, atau perintah tambahan: formatter dimuat otomatis sekitar 5 detik
setelah ZCode dimulai.

Sudah aktif atau belum? Ketik `- ` atau `` `kode` `` di composer: kalau langsung
terformat, aktif.

## Pasang

Butuh: macOS dengan ZCode terpasang di `/Applications`, dan `git`.

```sh
git clone https://github.com/dwindiramadhana/zcode-live-markdown.git ~/.zcode-composer-format
~/.zcode-composer-format/install-autostart.sh
```

Selesai. Buka ZCode seperti biasa.

`install-autostart.sh` mendaftarkan sebuah background item macOS khusus untuk user
Anda (LaunchAgent `io.github.dwindiramadhana.zcode-live-markdown`, tanpa password admin).
Ia terlihat di **System Settings → General → Login Items & Extensions**, dan macOS
mungkin menampilkan notifikasi bahwa sebuah background item ditambahkan. Saat idle
ia memakai sekitar 0,03% CPU dan 18 MB memori.

Formatter muncul sekitar 5 detik setelah jendela ZCode: ZCode baru bisa menerima
sinyal untuk memuatnya setelah beberapa detik berjalan.

### Perbarui

```sh
git -C ~/.zcode-composer-format pull && ~/.zcode-composer-format/install-autostart.sh
```

lalu restart ZCode.

### Lepas

```sh
~/.zcode-composer-format/uninstall.sh
```

Mencopot semuanya, termasuk background item-nya. ZCode sendiri tidak pernah
disentuh, jadi setelah itu ia jalan seperti bawaan.

## Yang bisa diketik

| Ketik | Hasil di composer |
| --- | --- |
| `- ` `* ` `+ ` lalu teks | bullet list (Enter / Shift+Enter = item baru; pada item kosong = keluar list) |
| `1. ` / `1) ` | numbered list (nomor lanjut otomatis) |
| `> ` | quote (Enter / Shift+Enter = baris quote berikutnya) |
| `` `kode` `` | inline code (chip monospace, latar abu) |
| `**tebal**` `*miring*` `_miring_` `~~coret~~` | gaya teks |
| ` ```js ` lalu Enter / Shift+Enter / ArrowDown | masuk ke blok kode: kotak abu berbingkai yang **sudah tertutup** — tidak perlu mengetik ```` ``` ```` penutup |
| Enter / Shift+Enter di baris kosong terakhir blok | keluar dari blok ke baris baru di bawahnya |
| ArrowDown di baris terakhir blok (atau di baris penutup) | keluar dari blok ke baris baru di bawahnya |
| ArrowUp di baris pertama blok | menyisipkan paragraf kosong di atas blok |
| `  - ` (2 spasi) | list bersarang |

Blok kode selalu mendapat kotaknya sendiri (terang maupun gelap), apa pun teks
di atasnya, dan **tanpa judul bahasa** — label ```` ```js ```` hanya terlihat
sementara saat kursor berada di baris itu.

**Backspace di dalam / di sekitar blok kode:**

| Posisi kursor | Hasil |
| --- | --- |
| di dalam blok kosong | blok terhapus |
| di awal baris kode pertama | fence dilepas, kode menjadi teks biasa |
| tepat sebelum baris penutup ```` ``` ```` | blok dibuka kembali (bisa lanjut mengetik kode) |

Penanda (`-`, `>`, `` ` ``, `**`) disembunyikan dan diganti tampilan visualnya; mereka
muncul kembali saat kursor berada di dalamnya sehingga tetap bisa diedit. Backspace
pada item list kosong menghapus bullet-nya.

Blok dikenali **per baris**, jadi ini bekerja:

```
tes list
- 1
- 2
```

`snake_case_name`, `__init__`, dan `2*3*4` **tidak** diformat (sengaja).

### Enter dan Shift+Enter

Di dalam list / quote / blok kode, **Enter maupun Shift+Enter melanjutkan blok itu**
(Shift+Enter = tombol newline bawaan ZCode). Shift+Enter di *tengah* teks item tetap
menjadi baris baru biasa di dalam item itu.

Sama seperti ChatGPT, Enter di dalam list tidak mengirim. Untuk kirim: tekan Enter
pada item kosong (keluar dari list), lalu Enter lagi — atau klik tombol kirim.
Kalau Anda lebih suka **Enter tetap mengirim** dari dalam list dan hanya Shift+Enter
yang melanjutkan: `"plainEnterContinues": false` di `config.json`.

Cmd/Ctrl+Enter tidak diubah. Jika panel `@mention` / slash-command sedang terbuka,
tombol Enter dan panah tetap untuk panel itu.

## Pesan yang sudah dikirim

Pesan Anda di transkrip dirender sebagai Markdown dengan gaya yang sama dengan
balasan AI (list, quote, inline code, blok kode dengan tombol salin, tabel, link —
link terbuka di browser lewat ZCode sendiri). Yang dikirim ke model tetap teks
mentah, begitu juga hasil tombol salin pesan.

- Pesan tanpa format Markdown tidak disentuh.
- Inline code memakai abu yang sama dengan di composer, dan penanda list (nomor /
  bullet) memakai abu yang lebih terbaca — gaya bawaan ZCode untuk keduanya nyaris
  tak terlihat di atas bubble abu. Balasan AI tidak diubah.
- Pesan yang memuat chip dari ZCode (mention, perintah) dibiarkan seadanya agar
  susunannya tidak berantakan.
- ZCode sendiri melipat setiap pesan yang panjang (sekitar 4 baris) sampai chevron
  di bawahnya diklik — itu perilaku bawaan ZCode, bukan dari patch.

## Konfigurasi (opsional)

Salin `config.example.json` menjadi `config.json` di folder `~/.zcode-composer-format`,
lalu restart ZCode.

| Opsi | Efek |
| --- | --- |
| `"plainEnterContinues": false` | Enter di dalam list/quote diserahkan ke ZCode (mis. mengirim); hanya Shift+Enter yang melanjutkan |
| `"enterContinues": false` | tidak ada kelanjutan otomatis sama sekali (penanda tetap diformat) |
| `"arrowExitsCodeBlock": false` | ArrowDown/ArrowUp di blok kode tidak diubah |
| `"renderUserMessages": false` | pesan Anda sendiri tampil sebagai teks mentah seperti bawaan |
| `"codeBlock": false` | blok kode ``` tidak diformat |

## Sering ditanya

**Apakah `ZCode.app` diubah?**
Tidak. Patch hidup di `~/.zcode-composer-format` dan dimuat ke ZCode yang sedang
berjalan lewat port inspector lokal, yang ditutup kembali sendiri ±3 detik kemudian.
Tanda tangan kode aplikasi tetap utuh dan update ZCode tidak menimpa apa pun.

**Kenapa perlu background item?**
ZCode tidak punya mekanisme plugin untuk composer. Satu-satunya cara memuat sesuatu
ke aplikasi Electron tanpa mengubahnya adalah lewat inspector-nya, dan itu baru bisa
dilakukan setelah prosesnya berjalan — jadi ada pihak yang harus menunggu ZCode
dimulai.

**Kalau ZCode dirilis dalam versi baru?**
Kalau struktur composer berubah sehingga patch tidak cocok lagi, patch mematikan
dirinya sendiri dan ZCode jalan normal. Hal yang sama terjadi setelah tiga error
tak terduga.

**Apa yang dikirim ke model?**
Markdown mentah, persis seperti yang Anda ketik. Tampilan di layar tidak pernah
mengubah isi pesan.

**Matikan sebentar tanpa mencopot?**
Di DevTools console ZCode jalankan `zcFmt.disable()`. Untuk mematikan autostart-nya
sampai login ulang: `launchctl bootout gui/$(id -u)/io.github.dwindiramadhana.zcode-live-markdown`.
Status: `launchctl print gui/$(id -u)/io.github.dwindiramadhana.zcode-live-markdown`.

**Windows dan Linux?**
Belum didukung. Inti patch tidak terikat macOS; yang perlu dibuat adalah launcher
dan autostart untuk masing-masing OS.

## Berkas

| Berkas | Fungsi |
| --- | --- |
| `composer-format.js` | patch-nya (berjalan di renderer ZCode) |
| `main-hook.cjs` | memuat patch ke halaman chat (proses utama ZCode) |
| `inject.cjs` | penyambung ke inspector lokal ZCode (lewat `127.0.0.1` satu kali) |
| `watcher.js` | background item: memuat formatter setiap kali ZCode dimulai |
| `install-autostart.sh` | mendaftarkan `watcher.js` sebagai LaunchAgent |
| `launch.sh` | memuat formatter ke ZCode yang berjalan (`--reinject`), atau memulai ZCode bersamanya |
| `install-launcher.sh` | opsional: ikon `ZCode Markdown.app` untuk memulai ZCode dengan formatter sudah terpasang; tidak diperlukan bersama autostart |
| `uninstall.sh` | mencopot semuanya |
| `tests/` | uji offline terhadap Lexical 0.42.0 asli (86 uji): `cd tests && npm install && node suite.mjs` |

## Catatan

- Diuji pada macOS 26.2 dengan ZCode 4.0.0 (Electron 44.7, Lexical 0.42.0).
- Log: `launcher.log`, `injector.log`, `watcher.log` di folder instalasi (tidak
  untuk di-commit).
- Patch tidak berisi kode dari aplikasi ZCode; ia hanya membaca struktur DOM + editor
  dari luar (nama class CSS untuk merender pesan disalin dari aplikasi, itupun hanya
  nama).

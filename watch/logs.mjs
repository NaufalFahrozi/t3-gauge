#!/usr/bin/env node
// Tarik log app dari jam lewat MTP (Windows), lalu ringkas. Pola MTP sama dengan watch/install.mjs.
//
//   node watch/logs.mjs                    # tarik log ke watch/out/logs/<YYYYMMDD-HHMMSS>/ lalu ringkas
//   node watch/logs.mjs --enable           # buat GARMIN/APPS/LOGS/T3Gauge.TXT supaya System.println tercatat
//   node watch/logs.mjs --disable          # hapus T3Gauge.TXT lagi (logging berhenti)
//   node watch/logs.mjs --enable --caliber # sama, untuk catatan fps jarum detik Caliber (juga --disable)
//   node watch/logs.mjs --device "<nama>"  # awalan nama perangkat di This PC (default: Forerunner)
//
// Sumber (SDK docs Core_Topics/Debugging & Core_Topics/Profiling):
// - System.println di jam asli ditulis ke GARMIN/APPS/LOGS/<NAMAPRG>.TXT, tapi cuma kalau file itu
//   sudah ada (nggak dibuat otomatis). Lewat 5 KB diarsip ke .BAK (maks ~10 KB total).
// - Crash app ditulis ke GARMIN/APPS/LOGS/CIQ_LOG.YAML (CIQ_LOG.TXT untuk API < 3.0.0).
// - Crash perangkat ditulis ke GARMIN/ERR_LOG.txt.
// - Build dengan `node watch/build.mjs --profile` (monkeyc -k) menulis GARMIN/APPS/LOGS/<NAMAPRG>.PRF.
// AiUsage.TXT = log dari instalasi lama sebelum app dipasang ulang bersih sebagai T3 Gauge (16 Des 2026).
//
// Hapus (--disable): sama seperti install.mjs, lewat IFileOperation tanpa dialog; cuma file bernama
// LOG_TARGETS di GARMIN/APPS/LOGS yang pernah dihapus. Hasil tarikan bisa berisi path build dan data
// pemakaian asli, jadi watch/out/ di-gitignore (watch/.gitignore).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
// Firmware menamai log dari nama PRG saat pertama dipasang per UUID; Caliber dulu dipasang sebagai T3GaugeFace.prg,
// jadi kedua namanya disiapkan.
const LOG_TARGETS = { app: ['T3Gauge.TXT'], caliber: ['T3GaugeCaliber.TXT', 'T3GaugeFace.TXT'] };
const TEXT_LOGS = Object.values(LOG_TARGETS).flat();
const LOG_FILES = ['CIQ_LOG.YAML', 'CIQ_LOG.BAK', 'CIQ_LOG.TXT', ...TEXT_LOGS, ...TEXT_LOGS.map((f) => f.replace('.TXT', '.BAK')), 'T3Gauge.PRF', 'AiUsage.TXT'];
const ROOT_FILES = ['ERR_LOG.txt'];
const USAGE = 'Pakai: node watch/logs.mjs [--enable | --disable] [--caliber] [--device "<nama>"]';

const PS = String.raw`
param([string]$Mode, [string]$Device, [string]$Dest, [string]$LogFile, [string]$Empty, [string]$LogNames, [string]$RootNames)
$ErrorActionPreference = 'Stop'

function Fail([int]$code, [string]$msg) {
  [Console]::Error.WriteLine($msg)
  exit $code
}
# Nama tampilan bisa tanpa ekstensi (setelan Explorer), jadi cek juga nama file aslinya. -eq di
# PowerShell nggak peka huruf besar/kecil, cocok dengan FAT di jam.
function NameOf($item) {
  $fn = $item.ExtendedProperty('System.FileName')
  if ($fn) { [string]$fn } else { [string]$item.Name }
}
function Child($item, [string]$name) {
  @($item.GetFolder.Items()) | Where-Object { $_.Name -eq $name } | Select-Object -First 1
}
function Files($folder, [string[]]$Names) {
  @($folder.Items()) | Where-Object { (-not $_.IsFolder) -and (($Names -contains $_.Name) -or ($Names -contains (NameOf $_))) }
}
# Bukan 'Dir': alias bawaan PowerShell (Get-ChildItem) menang atas fungsi bernama sama.
# Perangkat & folder dicari ulang tiap kali supaya daftar isi folder MTP nggak basi.
function Folder([string[]]$Path, [switch]$Optional) {
  $dir = $script:watch
  foreach ($name in $Path) {
    $dir = Child $dir $name
    if (-not $dir) {
      if ($Optional) { return $null }
      Fail 3 "Folder '$name' nggak ketemu di '$($script:watch.Name)'. Buka kunci jam lalu coba lagi."
    }
  }
  $dir.GetFolder
}
function LogsDir([switch]$Optional) {
  Folder @('Internal Storage', 'GARMIN', 'Apps', 'LOGS') -Optional:$Optional
}

$pc = (New-Object -ComObject Shell.Application).NameSpace(17)
$found = @(@($pc.Items()) | Where-Object { $_.Name.StartsWith($Device, [StringComparison]::OrdinalIgnoreCase) })
if ($found.Count -eq 0) {
  Fail 2 "Jam '$Device' nggak terdeteksi: colok jam via USB, buka kunci, tunggu muncul di Explorer, lalu coba lagi (tutup Garmin Express kalau terbuka)."
}
if ($found.Count -gt 1) {
  Fail 2 "Ada lebih dari satu perangkat berawalan '$Device': $(($found | ForEach-Object { $_.Name }) -join ', '). Pilih pakai --device."
}
$watch = $found[0]
Folder @('Internal Storage', 'GARMIN', 'Apps') | Out-Null

if ($Mode -eq 'pull') {
  $shell = New-Object -ComObject Shell.Application
  $target = $shell.NameSpace($Dest)
  if (-not $target) { Fail 5 "Folder tujuan '$Dest' nggak bisa dibuka." }
  $jobs = @()
  $logs = LogsDir -Optional
  if ($logs) { $jobs += @(Files $logs ($LogNames -split '\|')) }
  else { Write-Output "Folder GARMIN/APPS/LOGS belum ada di jam (belum pernah ada crash atau log)." }
  $garmin = Folder @('Internal Storage', 'GARMIN')
  $jobs += @(Files $garmin ($RootNames -split '\|'))
  if ($jobs.Count -eq 0) { Write-Output 'Nggak ada file log di jam.'; exit 0 }
  foreach ($item in $jobs) {
    $name = NameOf $item
    $size = $item.ExtendedProperty('System.Size')
    $local = Join-Path $Dest $name
    # 0x414 = FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOERRORUI. CopyHere asinkron dan ikut mati kalau
    # proses ini keluar, jadi tunggu sampai file lokal ada dan ukurannya cocok (atau stabil).
    $target.CopyHere($item, 0x414)
    $deadline = (Get-Date).AddSeconds(30)
    $ok = $false
    $last = -1
    $stable = 0
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Milliseconds 500
      if (-not (Test-Path -LiteralPath $local)) { continue }
      $len = (Get-Item -LiteralPath $local).Length
      if ($null -ne $size -and [long]$len -eq [long]$size) { $ok = $true; break }
      if ($null -eq $size) {
        if ($len -gt 0 -and $len -eq $last) {
          $stable++
          if ($stable -ge 2) { $ok = $true; break }
        } else {
          $stable = 0
        }
      }
      $last = $len
    }
    if ($ok) { Write-Output "PULLED $name" } else { [Console]::Error.WriteLine("Gagal menyalin $name dari jam (timeout).") }
  }
  exit 0
}

$logs = LogsDir -Optional
if (-not $logs) {
  if ($Mode -eq 'disable') {
    Write-Output "Folder GARMIN/APPS/LOGS belum ada di jam; logging memang sudah mati."
    exit 0
  }
  Fail 6 "Folder GARMIN/APPS/LOGS nggak ada di '$($watch.Name)'. Firmware biasanya membuatnya sendiri setelah app Connect IQ pernah jalan/crash; buat folder LOGS manual di GARMIN/APPS lewat Explorer kalau perlu, lalu coba lagi."
}

if ($Mode -eq 'enable') {
  if (@(Files $logs @($LogFile)).Count -gt 0) { Write-Output "$LogFile sudah ada di jam; logging sudah aktif."; exit 0 }
  $seedSize = (Get-Item -LiteralPath $Empty).Length
  $logs.CopyHere($Empty, 0x414)
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    $created = @(Files (LogsDir) @($LogFile)) | Select-Object -First 1
    if (-not $created) { continue }
    $seen = $created.ExtendedProperty('System.Size')
    if ($null -eq $seen) {
      Start-Sleep -Seconds 2
      Write-Output "$LogFile dibuat di GARMIN/APPS/LOGS; System.println app sekarang tercatat di jam."
      exit 0
    }
    if ([long]$seen -ge $seedSize) {
      Write-Output "$LogFile dibuat di GARMIN/APPS/LOGS; System.println app sekarang tercatat di jam."
      exit 0
    }
  }
  Fail 4 "Gagal: $LogFile belum muncul di jam setelah 30 detik. Coba lagi, atau buat file kosong itu manual lewat Explorer."
}

if ($Mode -eq 'disable') {
  $old = @(Files $logs @($LogFile))
  if ($old.Count -eq 0) { Write-Output "$LogFile memang nggak ada di jam; logging sudah mati."; exit 0 }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ShellDelete {
  [ComImport, Guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOperation {
    // Urutan harus sama dengan vtable; method yang nggak dipakai cuma pengisi slot.
    void Advise(); void Unadvise();
    void SetOperationFlags(uint flags);
    void SetProgressMessage(); void SetProgressDialog(); void SetProperties(); void SetOwnerWindow();
    void ApplyPropertiesToItem(); void ApplyPropertiesToItems(); void RenameItem(); void RenameItems();
    void MoveItem(); void MoveItems(); void CopyItem(); void CopyItems();
    void DeleteItem(IntPtr item, IntPtr sink);
    void DeleteItems(); void NewItem();
    void PerformOperations();
  }

  [DllImport("shell32.dll", PreserveSig = false)]
  static extern void SHGetIDListFromObject([MarshalAs(UnmanagedType.IUnknown)] object source, out IntPtr pidl);
  [DllImport("shell32.dll", PreserveSig = false)]
  static extern void SHCreateItemFromIDList(IntPtr pidl, ref Guid riid, out IntPtr item);

  public static void Delete(object folderItem) {
    IntPtr pidl = IntPtr.Zero, item = IntPtr.Zero;
    try {
      SHGetIDListFromObject(folderItem, out pidl);
      Guid shellItem = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
      SHCreateItemFromIDList(pidl, ref shellItem, out item);
      var op = (IFileOperation)Activator.CreateInstance(
        Type.GetTypeFromCLSID(new Guid("3ad05575-8857-4850-9277-11b85bdb8e09")));
      op.SetOperationFlags(0x414); // FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOERRORUI
      op.DeleteItem(item, IntPtr.Zero);
      op.PerformOperations();
    } finally {
      if (item != IntPtr.Zero) Marshal.Release(item);
      if (pidl != IntPtr.Zero) Marshal.FreeCoTaskMem(pidl);
    }
  }
}
'@
  foreach ($item in $old) { [ShellDelete]::Delete($item) }
  $deadline = (Get-Date).AddSeconds(15)
  while (@(Files (LogsDir) @($LogFile)).Count -gt 0) {
    if ((Get-Date) -gt $deadline) { Fail 4 "$LogFile di jam nggak bisa dihapus; hapus manual di Explorer lalu coba lagi." }
    Start-Sleep -Milliseconds 500
  }
  Write-Output "$LogFile dihapus dari jam; System.println app nggak tercatat lagi."
  exit 0
}
Fail 1 "Mode nggak dikenal: $Mode"
`;

let args;
try {
  ({ values: args } = parseArgs({
    options: {
      enable: { type: 'boolean' },
      disable: { type: 'boolean' },
      caliber: { type: 'boolean' },
      device: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  }));
} catch (e) {
  fail(`${e.message}\n${USAGE}`);
}

if (args.help) {
  console.log(USAGE);
  console.log('  (tanpa opsi)      Tarik log dari jam ke watch/out/logs/<YYYYMMDD-HHMMSS>/ lalu tampilkan ringkasan');
  console.log(`                    (${LOG_FILES.join(', ')} di GARMIN/APPS/LOGS, plus GARMIN/ERR_LOG.txt)`);
  console.log(`  --enable          Buat ${LOG_TARGETS.app[0]} kosong di GARMIN/APPS/LOGS supaya System.println tercatat di jam`);
  console.log(`  --disable         Hapus ${LOG_TARGETS.app[0]} dari GARMIN/APPS/LOGS (tanpa dialog)`);
  console.log(`  --caliber         Dengan --enable/--disable: ${LOG_TARGETS.caliber.join(' + ')} (fps jarum detik Caliber)`);
  console.log('  --device "<nama>" Awalan nama perangkat di This PC (default: Forerunner)');
  process.exit(0);
}

if (process.platform !== 'win32') {
  fail('Skrip ini cuma jalan di Windows. Salin GARMIN/APPS/LOGS dari jam secara manual.');
}
if (args.enable && args.disable) fail('Pilih salah satu: --enable atau --disable.');
const mode = args.enable ? 'enable' : args.disable ? 'disable' : 'pull';

const dest = mode === 'pull' ? join(HERE, 'out', 'logs', stamp(new Date())) : '';
if (dest) mkdirSync(dest, { recursive: true });

const tmp = mkdtempSync(join(tmpdir(), 't3gauge-logs-'));
let status = 0;
let output = '';
try {
  const script = join(tmp, 'logs.ps1');
  writeFileSync(script, '\uFEFF' + PS, 'utf8');
  const emptyDir = join(tmp, 'empty');
  mkdirSync(emptyDir);
  for (const logFile of mode === 'pull' ? TEXT_LOGS.slice(0, 1) : LOG_TARGETS[args.caliber ? 'caliber' : 'app']) {
    const empty = join(emptyDir, logFile);
    // 2 byte (CRLF), bukan 0 byte: Windows MTP CopyHere rawan menolak/macet untuk file 0 byte.
    writeFileSync(empty, '\r\n');
    output += execFileSync('powershell.exe', ['-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-Mode', mode, '-Device', args.device || 'Forerunner', '-Dest', dest || tmp, '-LogFile', logFile, '-Empty', empty,
      '-LogNames', LOG_FILES.join('|'), '-RootNames', ROOT_FILES.join('|')],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 600_000 });
  }
} catch (e) {
  status = e.status || 1;
  output += e.stdout || '';
  if (e.status === null || e.status === undefined) console.error(`PowerShell gagal: ${e.message}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

for (const line of output.split(/\r?\n/)) {
  if (line && !line.startsWith('PULLED ')) console.log(line);
}
if (mode === 'pull') {
  if (status === 0) summarize(dest);
  else if (existsSync(dest) && readdirSync(dest).length === 0) rmSync(dest, { recursive: true, force: true });
}
process.exit(status);

function summarize(dir) {
  const files = existsSync(dir) ? readdirSync(dir).sort() : [];
  if (files.length === 0) {
    rmSync(dir, { recursive: true, force: true });
    console.log('Nggak ada log yang ditarik.');
    return;
  }
  console.log(`\nDitarik ke ${dir}:`);
  for (const f of files) console.log(`  ${f.padEnd(14)} ${statSync(join(dir, f)).size} byte`);

  const find = (name) => files.find((f) => f.toLowerCase() === name.toLowerCase());
  const crashFiles = ['CIQ_LOG.YAML', 'CIQ_LOG.BAK'].map(find).filter(Boolean);
  console.log('\nCrash app (CIQ_LOG.YAML):');
  if (crashFiles.length === 0) {
    console.log('  nggak ada CIQ_LOG.YAML: belum ada app Connect IQ yang crash.');
  } else {
    const entries = crashFiles.flatMap((f) => parseCiqLog(readFileSync(join(dir, f), 'utf8')));
    const ours = entries.filter((e) => /t3\s*gauge|aiusage|ai usage/i.test(`${e.Filename} ${e.Appname}`));
    console.log(`  ${entries.length} crash tercatat (semua app), ${ours.length} dari T3 Gauge.`);
    for (const e of ours.slice(-5)) {
      console.log(`  - ${e.Time || '?'}  ${e.Error || '?'}: ${e.Details || ''}`);
      for (const s of e.stack.slice(0, 3)) console.log(`      at ${s.Function || '?'} (${s.File || '?'}:${s.Line || '?'})`);
    }
  }
  const legacyTxt = find('CIQ_LOG.TXT');
  if (legacyTxt) console.log(`  (ada juga ${legacyTxt}, format lama untuk API < 3.0.0)`);

  const err = find('ERR_LOG.txt');
  console.log(`\nCrash perangkat (GARMIN/ERR_LOG.txt): ${err ? `ADA, ${statSync(join(dir, err)).size} byte (lampirkan saat lapor ke forum Garmin)` : 'nggak ada'}`);

  for (const name of TEXT_LOGS) {
    const txt = find(name);
    if (!txt && name !== TEXT_LOGS[0]) continue;
    console.log(`\n${name} (System.println, 20 baris terakhir):`);
    if (!txt) {
      console.log(`  nggak ada. Aktifkan dulu: node watch/logs.mjs --enable, pakai app, lalu tarik lagi.`);
    } else {
      const lines = readFileSync(join(dir, txt), 'utf8').split(/\r?\n/).filter((l) => l.trim());
      if (lines.length === 0) console.log('  (masih kosong)');
      for (const l of lines.slice(-20)) console.log(`  ${l}`);
    }
  }
  const prf = find('T3Gauge.PRF');
  if (prf) console.log(`\nProfil: ${prf} (buka di simulator: File > View Profiler > Load).`);
}

// Pecah CIQ_LOG.YAML jadi entri per crash: tiap entri mulai di baris "Error:" tanpa indentasi.
function parseCiqLog(text) {
  const entries = [];
  let cur = null;
  let frame = null;
  for (const raw of text.split(/\r?\n/)) {
    const top = raw.match(/^([A-Za-z-]+):\s*(.*)$/);
    if (top) {
      if (top[1] === 'Error') {
        cur = { stack: [] };
        entries.push(cur);
      }
      if (cur && top[1] !== 'Stack') cur[top[1]] = unquote(top[2]);
      frame = null;
      continue;
    }
    if (!cur) continue;
    const item = raw.match(/^\s*-\s*([A-Za-z]+):\s*(.*)$/);
    const field = raw.match(/^\s+([A-Za-z]+):\s*(.*)$/);
    if (item) {
      frame = { [item[1]]: unquote(item[2]) };
      cur.stack.push(frame);
    } else if (field && frame) {
      frame[field[1]] = unquote(field[2]);
    }
  }
  return entries;
}

function unquote(s) {
  return s.trim().replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
}
function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function fail(msg) {
  console.error(msg);
  process.exit(1);
}

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface OcrPositionedWord {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowsOcrResult {
  lines: string[];
  words: OcrPositionedWord[];
}

const WIN_OCR_SCRIPT = `
param([string]$ImgPath, [string]$OutJsonPath)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Media.Ocr, ContentType=WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]

function WaitRt($op, $type) {
  $m = $asTaskGeneric.MakeGenericMethod($type)
  $t = $m.Invoke($null, @($op))
  $t.GetAwaiter().GetResult()
}

$bytes = [System.IO.File]::ReadAllBytes($ImgPath)
$stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$writer = New-Object Windows.Storage.Streams.DataWriter($stream)
$writer.WriteBytes($bytes)
$null = WaitRt ($writer.StoreAsync()) ([UInt32])
$stream.Seek(0)
$decoder = WaitRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = WaitRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {
  throw "Windows OCR language pack is not available."
}
$res = WaitRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

$lines = @()
$words = @()
foreach ($ln in $res.Lines) {
  $lines += $ln.Text
  foreach ($w in $ln.Words) {
    $words += @{
      text = $w.Text
      x = [Math]::Round($w.BoundingRect.X, 1)
      y = [Math]::Round($w.BoundingRect.Y, 1)
      width = [Math]::Round($w.BoundingRect.Width, 1)
      height = [Math]::Round($w.BoundingRect.Height, 1)
    }
  }
}

$payload = @{ lines = $lines; words = $words } | ConvertTo-Json -Depth 4 -Compress
[System.IO.File]::WriteAllText($OutJsonPath, $payload, [System.Text.Encoding]::UTF8)
`;

export async function runWindowsNativeOcr(base64Data: string): Promise<WindowsOcrResult> {
  if (process.platform !== 'win32') {
    throw new Error('Windows Native OCR is only available on Windows.');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-win-ocr-'));
  const imgPath = path.join(tmpDir, 'page.png');
  const scriptPath = path.join(tmpDir, 'ocr.ps1');
  const outPath = path.join(tmpDir, 'out.json');

  try {
    fs.writeFileSync(imgPath, Buffer.from(base64Data, 'base64'));
    fs.writeFileSync(scriptPath, WIN_OCR_SCRIPT, 'utf-8');

    await new Promise<void>((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ImgPath', imgPath, '-OutJsonPath', outPath],
        { timeout: 25000 },
        (err, _stdout, stderr) => {
          if (err) {
            reject(new Error(stderr || err.message));
          } else {
            resolve();
          }
        }
      );
    });

    const raw = fs.readFileSync(outPath, 'utf-8');
    const parsed = JSON.parse(raw) as { lines?: string[]; words?: OcrPositionedWord[] };
    return {
      lines: Array.isArray(parsed.lines) ? parsed.lines : [],
      words: Array.isArray(parsed.words) ? parsed.words : [],
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore temp cleanup failure
    }
  }
}

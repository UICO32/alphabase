import { join } from 'node:path'
import { runSystemOcr } from './system'

const OCR_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
trap { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
  $_.GetParameters().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
} | Select-Object -First 1

function Await-WinRT($operation, [Type]$type) {
  return $asTask.MakeGenericMethod($type).Invoke($null, @($operation)).GetAwaiter().GetResult()
}

$available = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
$chinese = $available | Where-Object { $_.LanguageTag -like 'zh-Hans*' } | Select-Object -First 1
$engine = if ($chinese) { [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($chinese) }
if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if ($null -eq $engine) {
  if ($available.Count -eq 0) { throw 'Windows OCR has no installed recognition languages.' }
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($available[0])
  if ($null -eq $engine) { throw 'Windows OCR could not initialize the installed recognition language.' }
}

$file = Await-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:ABASE_OCR_IMAGE)) ([Windows.Storage.StorageFile])
$stream = Await-WinRT ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
  $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $limit = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
  $scale = [Math]::Min(1.0, [double]$limit / [Math]::Max($decoder.PixelWidth, $decoder.PixelHeight))
  $transform = [Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics.Imaging, ContentType=WindowsRuntime]::new()
  if ($scale -lt 1) {
    $transform.ScaledWidth = [uint32][Math]::Max(1, [Math]::Floor($decoder.PixelWidth * $scale))
    $transform.ScaledHeight = [uint32][Math]::Max(1, [Math]::Floor($decoder.PixelHeight * $scale))
  }
  $bitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync(
    [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
    [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore,
    $transform,
    [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
    [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
  )) ([Windows.Graphics.Imaging.SoftwareBitmap])
  try {
    $result = Await-WinRT ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @(
      foreach ($line in $result.Lines) {
        if ($line.Words.Count -eq 0) { continue }
        $left = [double]::PositiveInfinity
        $top = [double]::PositiveInfinity
        $right = 0.0
        $bottom = 0.0
        foreach ($word in $line.Words) {
          $rect = $word.BoundingRect
          $left = [Math]::Min($left, $rect.X)
          $top = [Math]::Min($top, $rect.Y)
          $right = [Math]::Max($right, $rect.X + $rect.Width)
          $bottom = [Math]::Max($bottom, $rect.Y + $rect.Height)
        }
        @{
          text = $line.Text
          x = $left
          y = $top
          width = $right - $left
          height = $bottom - $top
        }
      }
    )
    @{ width = $bitmap.PixelWidth; height = $bitmap.PixelHeight; lines = $lines } | ConvertTo-Json -Depth 4 -Compress
  } finally {
    $bitmap.Dispose()
  }
} finally {
  $stream.Dispose()
}
`

const encodedScript = Buffer.from(OCR_SCRIPT, 'utf16le').toString('base64')

export async function runWindowsOcr(imagePath: string): Promise<string> {
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return runSystemOcr(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedScript], {
    ABASE_OCR_IMAGE: imagePath,
  })
}

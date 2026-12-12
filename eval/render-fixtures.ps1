# Renders eval images from ground-truth text files (eval/fixtures/sources) so the truth is exact by construction.
# Usage: powershell -File eval/render-fixtures.ps1
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$cfg = Get-Content (Join-Path $root "fixtures.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$outDir = Join-Path $root "fixtures/images"
New-Item -ItemType Directory -Force $outDir | Out-Null

$fmt = [System.Drawing.StringFormat]::GenericTypographic.Clone()
$fmt.FormatFlags = $fmt.FormatFlags -bor [System.Drawing.StringFormatFlags]::MeasureTrailingSpaces

foreach ($c in $cfg.cases) {
  $lines = Get-Content (Join-Path $root "fixtures/sources/$($c.source)") -Encoding UTF8
  $font = New-Object System.Drawing.Font("Consolas", [float]$c.font)
  $probe = New-Object System.Drawing.Bitmap 10, 10
  $pg = [System.Drawing.Graphics]::FromImage($probe)
  $maxW = 0
  foreach ($l in $lines) { $w = $pg.MeasureString($l, $font, 10000, $fmt).Width; if ($w -gt $maxW) { $maxW = $w } }
  $lineH = [math]::Ceiling($font.GetHeight($pg) * 1.35)
  $pg.Dispose(); $probe.Dispose()
  $W = [int]([math]::Ceiling($maxW) + 40); $H = [int]($lines.Count * $lineH + 30)

  $bmp = New-Object System.Drawing.Bitmap $W, $H
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::FromArgb(30, 30, 30))
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $y = 15
  foreach ($l in $lines) {
    $brush = [System.Drawing.Brushes]::WhiteSmoke
    if ($l -match '^(Traceback|ERROR|\w*Error:|\s+File |\s+at )') { $brush = [System.Drawing.Brushes]::Tomato }
    elseif ($l -match '^\$ ' -or $c.text_lines -contains $l) { $brush = [System.Drawing.Brushes]::Silver }
    $g.DrawString($l, $font, $brush, 20, $y, $fmt); $y += $lineH
  }
  $g.Dispose()

  if ([double]$c.scale -lt 1) {
    # Blur by down- then up-sampling.
    $sw = [int][math]::Max(1, $W * [double]$c.scale); $sh = [int][math]::Max(1, $H * [double]$c.scale)
    $small = New-Object System.Drawing.Bitmap $sw, $sh
    $gs = [System.Drawing.Graphics]::FromImage($small); $gs.InterpolationMode = "HighQualityBicubic"; $gs.DrawImage($bmp, 0, 0, $sw, $sh); $gs.Dispose()
    $big = New-Object System.Drawing.Bitmap $W, $H
    $gb = [System.Drawing.Graphics]::FromImage($big); $gb.InterpolationMode = "HighQualityBicubic"; $gb.DrawImage($small, 0, 0, $W, $H); $gb.Dispose()
    $bmp.Dispose(); $small.Dispose(); $bmp = $big
  }
  $out = Join-Path $outDir "$($c.name).png"
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  "{0,-14} {1}x{2}  {3} bytes" -f $c.name, $W, $H, (Get-Item $out).Length
}

[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$iconDirectory = Join-Path (Split-Path -Parent $PSScriptRoot) 'icons'
[xml]$svg = Get-Content -LiteralPath (Join-Path $iconDirectory 'smiley.svg') -Raw
# Rasterize this source's circle and single cubic-path primitives with .NET.
foreach ($size in 16, 32, 48, 128) {
    $large = New-Object Drawing.Bitmap ($size * 4), ($size * 4)
    $graphics = [Drawing.Graphics]::FromImage($large)
    $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $scale = [single]($size * 4 / 128)
    $graphics.ScaleTransform($scale, $scale)
    foreach ($circle in $svg.svg.circle) {
        $brush = New-Object Drawing.SolidBrush ([Drawing.ColorTranslator]::FromHtml($circle.fill))
        $radius = [single]$circle.r
        $graphics.FillEllipse($brush, ([single]$circle.cx - $radius), ([single]$circle.cy - $radius), (2 * $radius), (2 * $radius))
        $brush.Dispose()
    }
    $curve = $svg.svg.path
    if ($curve.d -notmatch '^M[\d .-]+ C[\d .-]+$') { throw 'Expected one M/C smile path.' }
    $points = @([regex]::Matches($curve.d, '-?\d+(?:\.\d+)?') | ForEach-Object { [single]::Parse($_.Value, [Globalization.CultureInfo]::InvariantCulture) })
    if ($points.Count -ne 8) { throw 'Expected four cubic control points.' }
    $pen = New-Object Drawing.Pen ([Drawing.ColorTranslator]::FromHtml($curve.stroke)), ([single]$curve.'stroke-width')
    $pen.StartCap = $pen.EndCap = [Drawing.Drawing2D.LineCap]::Round
    $graphics.DrawBezier($pen, $points[0], $points[1], $points[2], $points[3], $points[4], $points[5], $points[6], $points[7])
    $pen.Dispose(); $graphics.Dispose()
    $bitmap = New-Object Drawing.Bitmap $size, $size
    $output = [Drawing.Graphics]::FromImage($bitmap)
    $output.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $output.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $output.DrawImage($large, 0, 0, $size, $size)
    $bitmap.Save((Join-Path $iconDirectory "icon$size.png"), [Drawing.Imaging.ImageFormat]::Png)
    $output.Dispose(); $bitmap.Dispose(); $large.Dispose()
}

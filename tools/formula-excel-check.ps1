# Formül vektörlerini Microsoft Excel'de (COM) yeniden hesaplatıp sonuçları JSON olarak yazar; ardından motorla karşılaştırır.
#   powershell -ExecutionPolicy Bypass -File tools/formula-excel-check.ps1
# Gereken: Windows + Excel. Çıktı geçici klasöre yazılır. Ayrıntı: docs/features/formula.md "Doğrulama".
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path ([IO.Path]::GetTempPath()) ('vc-formula-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
$xlsx = Join-Path $dir 'vektorler.xlsx'
$json = Join-Path $dir 'excel.json'
& node (Join-Path $root 'tools/formula-vectors.mjs') yaz $xlsx
$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false
$xl.DisplayAlerts = $false
try {
  $wb = $xl.Workbooks.Open($xlsx)
  $xl.CalculateFull()
  $ws = $wb.Worksheets.Item(1)
  $n = $ws.UsedRange.Rows.Count
  $res = @()
  for ($i = 1; $i -le $n; $i++) {
    $v = $ws.Cells.Item($i, 7).Value2
    if ($v -is [int]) { $res += @{ e = [string]$v } }
    elseif ($v -is [bool]) { $res += @{ b = $v } }
    elseif ($v -is [double]) { $res += @{ n = $v.ToString('R', [Globalization.CultureInfo]::InvariantCulture) } }
    elseif ($null -eq $v) { $res += @{ z = 1 } }
    else { $res += @{ s = [string]$v } }
  }
  $res | ConvertTo-Json -Depth 3 | Out-File -Encoding utf8 $json
  $wb.Close($false)
} finally {
  $xl.Quit()
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
}
& node (Join-Path $root 'tools/formula-vectors.mjs') karsilastir $json
Remove-Item -Recurse -Force $dir

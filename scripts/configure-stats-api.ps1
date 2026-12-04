param([Parameter(Mandatory=$true)][string]$TargetPath,[Parameter(Mandatory=$true)][string]$ResultPath)
$ErrorActionPreference = 'Stop'
try {
    if (-not (Test-Path -LiteralPath $TargetPath -PathType Leaf)) { throw 'Fichier introuvable.' }
    $bytes = [IO.File]::ReadAllBytes($TargetPath)
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { $encoding = New-Object System.Text.UTF8Encoding($true) }
    elseif ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) { $encoding = [Text.Encoding]::Unicode }
    elseif ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFE -and $bytes[1] -eq 0xFF) { $encoding = [Text.Encoding]::BigEndianUnicode }
    else { $encoding = [Text.Encoding]::Default }
    $content = $encoding.GetString($bytes)
    $newline = if ($content.Contains("`r`n")) { "`r`n" } else { "`n" }
    $hadFinalNewline = $content.EndsWith("`n") -or $content.EndsWith("`r")
    $lines = New-Object 'System.Collections.Generic.List[string]'
    foreach ($line in [regex]::Split($content, "`r`n|`n|`r")) { $lines.Add($line) }
    $sectionName = '[TAGame.MatchStatsExporter_TA]'
    $sectionIndex = -1
    for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i].Trim() -ieq $sectionName) { $sectionIndex = $i; break } }
    $required = [ordered]@{ Port='49123'; WebPort='49124'; PacketSendRate='30' }
    if ($sectionIndex -lt 0) {
        if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -ne '') { $lines.Add('') }
        $lines.Add($sectionName)
        foreach ($key in $required.Keys) { $lines.Add($key + '=' + $required[$key]) }
    } else {
        $sectionEnd = $lines.Count
        for ($i = $sectionIndex + 1; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '^\s*\[[^\]]+\]\s*$') { $sectionEnd = $i; break } }
        $found = @{}
        for ($i = $sectionIndex + 1; $i -lt $sectionEnd; $i++) {
            foreach ($key in $required.Keys) {
                if ($lines[$i] -match ('^\s*' + [regex]::Escape($key) + '\s*=')) { $lines[$i] = $key + '=' + $required[$key]; $found[$key] = $true; break }
            }
        }
        foreach ($key in $required.Keys) { if (-not $found.ContainsKey($key)) { $lines.Insert($sectionEnd, $key + '=' + $required[$key]); $sectionEnd++ } }
    }
    $updated = [string]::Join($newline, $lines.ToArray())
    if ($hadFinalNewline -and -not ($updated.EndsWith("`n") -or $updated.EndsWith("`r"))) { $updated += $newline }
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backupPath = $TargetPath + '.adri1-backup-' + $stamp + '.bak'
    $suffix = 1
    while (Test-Path -LiteralPath $backupPath) { $backupPath = $TargetPath + '.adri1-backup-' + $stamp + '-' + $suffix + '.bak'; $suffix++ }
    Copy-Item -LiteralPath $TargetPath -Destination $backupPath
    $tempPath = $TargetPath + '.adri1-' + [guid]::NewGuid().ToString('N') + '.tmp'
    [IO.File]::WriteAllText($tempPath, $updated, $encoding)
    Move-Item -LiteralPath $tempPath -Destination $TargetPath -Force
    $result = [ordered]@{ targetPath=$TargetPath; backupPath=$backupPath }
    [IO.File]::WriteAllText($ResultPath, ($result | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
    exit 0
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
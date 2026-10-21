# SafeSpace Phase-0 — publish to a PRIVATE GitHub repo on Windows
# Create an EMPTY private repository on GitHub first (no README/.gitignore/license).
# Run: powershell -ExecutionPolicy Bypass -File .\scripts\publish_private_github.ps1 -RepoUrl "https://github.com/ManhTanTran/safespace.git"
# The script never asks for a personal access token or stores credentials.
param(
    [Parameter(Mandatory=$true)]
    [ValidatePattern('^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(?:\.git)?$')]
    [string]$RepoUrl
)
$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RepoRoot
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "Git not found. Install Git for Windows and reopen PowerShell." }
foreach ($path in @('.gitignore', '.env.example', 'README.md', 'contracts\\ml-inference.openapi.yaml')) {
    if (-not (Test-Path $path)) { throw "Missing Phase 0 file: $path" }
}
Write-Host "Publishing folder: $RepoRoot"
if (-not (Test-Path '.git')) {
    git init -b main
    if ($LASTEXITCODE -ne 0) { throw "git init failed" }
}
git branch -M main
if ($LASTEXITCODE -ne 0) { throw "git branch -M main failed" }
$existingRemote = (git remote get-url origin 2>$null)
if ($LASTEXITCODE -eq 0) {
    if ($existingRemote -ne $RepoUrl) { throw "Existing origin ($existingRemote) differs from requested URL ($RepoUrl). Resolve manually." }
} else {
    git remote add origin $RepoUrl
    if ($LASTEXITCODE -ne 0) { throw "git remote add failed" }
}
git add .
if ($LASTEXITCODE -ne 0) { throw "git add failed" }
$staged = @(git diff --cached --name-only)
$bad = @($staged | Where-Object {
    $_ -match '(^|/)\.env($|\.)' -and $_ -ne '.env.example' -or
    $_ -match '(\.safetensors|\.bin|\.pt|\.pth|\.onnx|\.pem|\.key|\.p12|\.pfx|\.csv|\.parquet|\.zip|\.sqlite3|\.db)$' -or
    $_ -match '(^|/)(data/raw|data/private|checkpoints|outputs)/'
})
if ($bad.Count -gt 0) {
    Write-Host "Unsafe staged files detected:" -ForegroundColor Red
    $bad | ForEach-Object { Write-Host $_ }
    throw "Review .gitignore and unstage unsafe files before pushing."
}
Write-Host "Staged files: $($staged.Count)"
git status --short
if ($LASTEXITCODE -ne 0) { throw "git status failed" }
if ($staged.Count -gt 0) {
    git commit -m "chore: bootstrap SafeSpace Phase 0 architecture and contracts"
    if ($LASTEXITCODE -ne 0) { throw "git commit failed. Configure git user.name and user.email if prompted." }
}
git push -u origin main
if ($LASTEXITCODE -ne 0) { throw "git push failed: verify the PRIVATE repo exists and GitHub authentication works." }
Write-Host "SUCCESS: $RepoUrl" -ForegroundColor Green

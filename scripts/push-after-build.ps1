# Auto-push after successful production build.
# Stages all tracked changes, commits if anything changed, and pushes to origin.
$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path "."
Set-Location $repoRoot

# Stage everything tracked (respects .gitignore)
git add -A

# Check if there are changes to commit
$status = git status --porcelain
if ($status) {
    $commitMsg = "chore: auto-push after build $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
    git commit -m "$commitMsg" | Out-Null
    Write-Host "Committed changes."
} else {
    Write-Host "No changes to commit."
}

# Push to origin
git push origin HEAD | Out-Null
Write-Host "Pushed to origin."

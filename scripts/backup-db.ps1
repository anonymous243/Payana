# Encrypted PostgreSQL backup, run by the owner from a trusted Windows machine.
#
#   powershell -ExecutionPolicy Bypass -File scripts\backup-db.ps1
#
# - Prompts for the database URL (Railway Postgres > Connect > *public* URL) and a backup
#   passphrase. Neither is printed, saved, or put on a command line.
# - pg_dump runs inside Docker's postgres:18 image (no local install needed). pg_dump must be
#   >= the server version; production runs Postgres 18, so a 16 image fails. Docker Desktop must be running.
# - Output: backups\payana-<env>-<yyyyMMdd-HHmm>.dump.enc (AES-256, PBKDF2), plain dump deleted.
# - Keep the passphrase in your password manager. Without it the backup cannot be restored.
# - Copy the .enc file off this laptop (e.g. Google Drive). Test it with scripts\restore-drill.ps1.

param([string]$Label = "prod")
$ErrorActionPreference = "Stop"

$openssl = "C:\Program Files\Git\usr\bin\openssl.exe"
if (-not (Test-Path $openssl)) { throw "openssl not found at $openssl (it ships with Git for Windows)." }
docker version --format "{{.Server.Version}}" *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Desktop is not running." }

function Read-Secret([string]$prompt) {
  $s = Read-Host -AsSecureString $prompt
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

$dbUrl = Read-Secret "Database URL (public proxy URL, input hidden)"
$uri = [Uri]$dbUrl
if ($uri.Scheme -notin @("postgres", "postgresql")) { throw "That does not look like a postgres:// URL." }
$userInfo = $uri.UserInfo.Split(":", 2)

$pass1 = Read-Secret "Backup passphrase (min 16 characters)"
$pass2 = Read-Secret "Repeat passphrase"
if ($pass1 -ne $pass2) { throw "Passphrases do not match." }
if ($pass1.Length -lt 16) { throw "Use at least 16 characters." }

$dir = Join-Path (Get-Location) "backups"
New-Item -ItemType Directory -Force $dir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
$plain = "payana-$Label-$stamp.dump"
$plainPath = Join-Path $dir $plain
$encPath = "$plainPath.enc"

# Connection details go to Docker as inherited environment variables, not on the command line.
$env:PGHOST = $uri.Host
$env:PGPORT = if ($uri.Port -gt 0) { "$($uri.Port)" } else { "5432" }
$env:PGUSER = [Uri]::UnescapeDataString($userInfo[0])
$env:PGPASSWORD = [Uri]::UnescapeDataString($userInfo[1])
$env:PGDATABASE = $uri.AbsolutePath.TrimStart("/")
$env:PGSSLMODE = "require"
try {
  Write-Host "Dumping database..."
  docker run --rm -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE `
    -v "${dir}:/backup" postgres:18-alpine `
    pg_dump --format=custom --no-owner --no-privileges --file "/backup/$plain"
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed (exit $LASTEXITCODE)." }

  Write-Host "Encrypting..."
  $env:PAYANA_BACKUP_PASS = $pass1
  & $openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -in $plainPath -out $encPath -pass env:PAYANA_BACKUP_PASS
  if ($LASTEXITCODE -ne 0) { throw "Encryption failed." }
}
finally {
  foreach ($n in "PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE", "PGSSLMODE", "PAYANA_BACKUP_PASS") {
    Remove-Item "Env:\$n" -ErrorAction SilentlyContinue
  }
  if (Test-Path $plainPath) { Remove-Item $plainPath -Force }
  $dbUrl = $null; $pass1 = $null; $pass2 = $null
}

$sizeMb = [math]::Round((Get-Item $encPath).Length / 1MB, 2)
Write-Host "Backup written: $encPath ($sizeMb MB)"
Write-Host "Next: copy it off this machine, then test it with: powershell -ExecutionPolicy Bypass -File scripts\restore-drill.ps1 `"$encPath`""

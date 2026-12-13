# Restore drill: proves an encrypted backup can actually be restored. Touches no real database.
#
#   powershell -ExecutionPolicy Bypass -File scripts\restore-drill.ps1 backups\payana-prod-YYYYMMDD-HHmm.dump.enc
#
# Decrypts the file, restores it into a throwaway local Docker Postgres 16 container, prints
# row counts for key tables and the latest applied migration, then deletes the container and
# the decrypted copy. Counts only: no customer data is printed.
# Record the date and result in docs/ops.md (Backups > Restore drill log).

param([Parameter(Mandatory = $true)][string]$BackupFile)
$ErrorActionPreference = "Stop"

$openssl = "C:\Program Files\Git\usr\bin\openssl.exe"
if (-not (Test-Path $BackupFile)) { throw "File not found: $BackupFile" }
docker version --format "{{.Server.Version}}" *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker Desktop is not running." }

$s = Read-Host -AsSecureString "Backup passphrase (input hidden)"
$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
try { $env:PAYANA_BACKUP_PASS = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }

$name = "payana-restore-drill"
$plain = Join-Path $env:TEMP ("payana-drill-" + [Guid]::NewGuid().ToString("N") + ".dump")
$started = Get-Date
try {
  & $openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in $BackupFile -out $plain -pass env:PAYANA_BACKUP_PASS
  if ($LASTEXITCODE -ne 0) { throw "Could not decrypt (wrong passphrase or damaged file)." }
  Remove-Item Env:\PAYANA_BACKUP_PASS -ErrorAction SilentlyContinue

  docker rm -f $name *> $null
  # Throwaway container, not published on any port.
  docker run -d --name $name -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=drill postgres:18-alpine | Out-Null
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 2
    docker exec $name pg_isready -U postgres -d drill *> $null
    if ($LASTEXITCODE -eq 0) { break }
  }
  if ($LASTEXITCODE -ne 0) { throw "Drill database did not start." }

  docker cp $plain "${name}:/tmp/restore.dump" | Out-Null
  Write-Host "Restoring..."
  docker exec $name pg_restore --no-owner --no-privileges --exit-on-error -U postgres -d drill /tmp/restore.dump
  if ($LASTEXITCODE -ne 0) { throw "pg_restore failed: this backup is NOT restorable." }

  $q = @"
SELECT 'users' AS t, count(*) FROM users
UNION ALL SELECT 'properties', count(*) FROM properties
UNION ALL SELECT 'bookings', count(*) FROM bookings
UNION ALL SELECT 'refunds', count(*) FROM refunds
UNION ALL SELECT 'payouts', count(*) FROM payouts
UNION ALL SELECT 'audit_logs', count(*) FROM audit_logs;
SELECT version AS latest_migration, applied_at FROM schema_migrations ORDER BY applied_at DESC LIMIT 1;
"@
  docker exec $name psql -U postgres -d drill -v ON_ERROR_STOP=1 -c $q
  if ($LASTEXITCODE -ne 0) { throw "Restored, but the check queries failed." }

  $mins = [math]::Round(((Get-Date) - $started).TotalMinutes, 1)
  Write-Host "RESTORE DRILL PASSED in $mins min. Compare the counts with production's admin overview."
}
finally {
  Remove-Item Env:\PAYANA_BACKUP_PASS -ErrorAction SilentlyContinue
  docker rm -f $name *> $null
  if (Test-Path $plain) { Remove-Item $plain -Force }
}

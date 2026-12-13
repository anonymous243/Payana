# One-time STAGING database setup, run by the owner from this laptop (repo folder).
#
#   powershell -ExecutionPolicy Bypass -File scripts\staging-setup.ps1
#
# Needs: Docker Desktop running, Node installed, internet. Takes ~5 minutes.
# Everything secret is typed/pasted at hidden prompts; nothing secret is printed or saved.
# Steps: 1) migrations  2) payana_app role + grants  3) verify roles  4) super admin
#        5) admin MFA (scan QR / key in your authenticator)  6) fake staging data
# It refuses to run if the database name/host looks like production (asks you to confirm).

$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

function Read-Secret([string]$prompt) {
  $s = Read-Host -AsSecureString $prompt
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
function Step([string]$t) { Write-Host ""; Write-Host "=== $t ===" -ForegroundColor Cyan }
function Check([string]$what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE). Nothing after this step was run." } }

docker version --format "{{.Server.Version}}" *> $null
if ($LASTEXITCODE -ne 0) { throw "Start Docker Desktop first." }

Write-Host "Railway > staging environment > Postgres > Connect > copy the PUBLIC URL (proxy.rlwy.net...)."
$ownerUrl = Read-Secret "Staging Postgres PUBLIC URL (hidden)"
$u = [Uri]$ownerUrl
if ($u.Scheme -notin @("postgres", "postgresql")) { throw "Not a postgres:// URL." }
if ($u.Host -like "*.railway.internal") { throw "That is the PRIVATE URL. Use Postgres > Connect > Public Network (host ends in proxy.rlwy.net)." }
$hostPortDb = "$($u.Host):$($u.Port)$($u.AbsolutePath)"
Write-Host "Target: $hostPortDb" -ForegroundColor Yellow
$ok = Read-Host "Is this the STAGING database (not production)? Type STAGING to continue"
if ($ok -ne "STAGING") { throw "Stopped." }

Write-Host "Copy these from Railway > staging web service > Variables (they must match exactly):"
$mfaKey = Read-Secret "MFA_ENCRYPTION_KEY (hidden)"
$piiKey = Read-Secret "PII_ENCRYPTION_KEY (hidden)"
$hashSalt = Read-Secret "HASH_SALT (hidden)"
$sessionSecret = Read-Secret "SESSION_SECRET (hidden)"
$adminEmail = (Read-Host "Your admin email (gets super_admin on staging)").Trim().ToLower()
$allow = (Read-Host "STAGING_EMAIL_ALLOWLIST (comma separated, same as Railway)").Trim()

# New random password for the least-privilege app role.
$bytes = New-Object byte[] 24
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$appPw = ([Convert]::ToBase64String($bytes)) -replace "[+/=]", "x"

$names = @("DATABASE_URL", "MIGRATION_DATABASE_URL", "APP_DATABASE_URL", "APP_ENV", "STAGING_DB_HOST",
  "MFA_ENCRYPTION_KEY", "PII_ENCRYPTION_KEY", "HASH_SALT", "SESSION_SECRET", "SUPER_ADMIN_EMAILS",
  "STAGING_ADMIN_EMAIL", "STAGING_EMAIL_ALLOWLIST", "ADMIN_EMAIL", "APP_DB_PASSWORD",
  "PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE", "PGSSLMODE")
try {
  $env:DATABASE_URL = $ownerUrl
  $env:MIGRATION_DATABASE_URL = $ownerUrl
  $env:APP_ENV = "staging"
  $env:STAGING_DB_HOST = $hostPortDb
  $env:MFA_ENCRYPTION_KEY = $mfaKey
  $env:PII_ENCRYPTION_KEY = $piiKey
  $env:HASH_SALT = $hashSalt
  $env:SESSION_SECRET = $sessionSecret
  $env:SUPER_ADMIN_EMAILS = $adminEmail
  $env:STAGING_ADMIN_EMAIL = $adminEmail
  $env:STAGING_EMAIL_ALLOWLIST = $allow
  $env:ADMIN_EMAIL = $adminEmail

  Step "1/6 Migrations"
  npm run migrate
  Check "Migrations"

  Step "2/6 App role payana_app + grants"
  $ui = $u.UserInfo.Split(":", 2)
  $env:PGHOST = $u.Host; $env:PGPORT = "$($u.Port)"; $env:PGDATABASE = $u.AbsolutePath.TrimStart("/")
  $env:PGUSER = [Uri]::UnescapeDataString($ui[0]); $env:PGPASSWORD = [Uri]::UnescapeDataString($ui[1])
  $env:PGSSLMODE = "require"; $env:APP_DB_PASSWORD = $appPw
  $scripts = (Resolve-Path "scripts").Path
  # The password reaches psql through an environment variable (\getenv), never a command line.
  $psqlIn = "\getenv pw APP_DB_PASSWORD`nSET app.db_password = :'pw';`nSET app.force_password_change = 'true';`n\i /s/setup-db-roles.sql`n\i /s/grant-new-tables.sql`n"
  $psqlIn | docker run --rm -i -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e APP_DB_PASSWORD `
    -v "${scripts}:/s:ro" postgres:16-alpine psql -v ON_ERROR_STOP=1 -q
  Check "Role setup"

  Step "3/6 Verify payana_app permissions"
  $env:APP_DATABASE_URL = "postgresql://payana_app:$appPw@$($u.Host):$($u.Port)$($u.AbsolutePath)?sslmode=require"
  npx --yes tsx scripts/verify-db-roles.ts
  Check "Role verification"
  Remove-Item Env:\APP_DATABASE_URL

  Step "4/6 Super admin"
  npx --yes tsx scripts/seed-super-admin.ts
  Check "Super admin seed"

  Step "5/6 Admin MFA (have your authenticator app ready)"
  npx --yes tsx scripts/enroll-admin-mfa.ts --email $adminEmail
  Check "MFA enrollment"

  Step "6/6 Fake staging data"
  npx --yes tsx scripts/seed-staging.ts
  Check "Staging seed"

  # The web service must connect as payana_app (least privilege), over Railway's private network.
  $internal = "postgresql://payana_app:$appPw@postgres.railway.internal:5432$($u.AbsolutePath)"
  Set-Clipboard -Value $internal
  Write-Host ""
  Write-Host "ALL DONE." -ForegroundColor Green
  Write-Host "Your clipboard now holds the app database URL (user payana_app, private host)."
  Write-Host "Railway > staging web service > Variables > DATABASE_URL > paste it (replace the old value) > redeploy."
  Write-Host "If your Postgres service is not named 'Postgres', fix the host part to <service-name>.railway.internal."
  Write-Host "Then clear the clipboard (copy any other text)."
}
finally {
  foreach ($n in $names) { Remove-Item "Env:\$n" -ErrorAction SilentlyContinue }
  $ownerUrl = $null; $mfaKey = $null; $piiKey = $null; $hashSalt = $null; $sessionSecret = $null; $appPw = $null
}


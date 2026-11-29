param([switch]$Auto)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security

$dir = Join-Path $env:LOCALAPPDATA 'moodle-mcp'
$credPath = Join-Path $dir 'credentials.bin'

if ($Auto) {
  if (-not (Test-Path $credPath)) { throw 'No hay contraseña guardada. Ejecuta `npm run login` una vez.' }
  $json = [Text.Encoding]::UTF8.GetString(
    [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($credPath), $null, 'CurrentUser')
  )
  $cred = $json | ConvertFrom-Json
  $base = $cred.base
  $user = $cred.username
  $pass = $cred.password
} else {
  $base = if ($env:MOODLE_URL) { $env:MOODLE_URL.TrimEnd('/') } else { 'https://campusvirtual.frm.utn.edu.ar' }
  $user = Read-Host 'Usuario del campus'
  $secure = Read-Host 'Contraseña' -AsSecureString
  $pass = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  )
}

$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$login = Invoke-WebRequest -Uri "$base/login/index.php" -WebSession $session -UseBasicParsing
if ($login.Content -notmatch 'name="logintoken" value="([^"]+)"') {
  throw 'No encontré el logintoken en la página de login.'
}
$token = $Matches[1]

$res = Invoke-WebRequest -Uri "$base/login/index.php" -Method Post -WebSession $session -UseBasicParsing -Body @{
  username   = $user
  password   = $pass
  logintoken = $token
  anchor     = ''
}

$sesskey = $null
if ($res.Content -match '"sesskey":"([^"]+)"') { $sesskey = $Matches[1] }
if (-not $sesskey) {
  throw 'Login fallido: el campus no devolvió sesskey. Revisa usuario y contraseña.'
}

# Moodle entrega sesskey y cookies también a invitados: hay que probar que la sesión sirve.
$check = Invoke-WebRequest -Uri "$base/lib/ajax/service.php?sesskey=$sesskey" -Method Post -WebSession $session -UseBasicParsing -ContentType 'application/json' -Body '[{"index":0,"methodname":"core_course_get_enrolled_courses_by_timeline_classification","args":{"classification":"all","limit":1,"offset":0}}]'
if ($check.Content -match 'servicerequireslogin|invalidsesskey') {
  throw 'Usuario o contraseña incorrectos, o la cuenta está bloqueada.'
}

$cookies = @($session.Cookies.GetCookies([uri]$base) | ForEach-Object {
  [ordered]@{ name = $_.Name; value = $_.Value }
})
if ($cookies.Count -eq 0) { throw 'Login fallido: no se guardaron cookies.' }

New-Item -ItemType Directory -Force -Path $dir | Out-Null

$payload = [ordered]@{
  base    = $base
  sesskey = $sesskey
  cookies = $cookies
  savedAt = (Get-Date).ToString('o')
} | ConvertTo-Json -Depth 5 -Compress

$blob = [Security.Cryptography.ProtectedData]::Protect(
  [Text.Encoding]::UTF8.GetBytes($payload), $null, 'CurrentUser'
)
# Escritura atómica: si el proceso muere a mitad, session.bin sigue intacto.
[IO.File]::WriteAllBytes((Join-Path $dir 'session.bin.tmp'), $blob)
Move-Item -Force (Join-Path $dir 'session.bin.tmp') (Join-Path $dir 'session.bin')

if (-not $Auto) {
  $credPayload = [ordered]@{ base = $base; username = $user; password = $pass } |
    ConvertTo-Json -Compress
  $credBlob = [Security.Cryptography.ProtectedData]::Protect(
    [Text.Encoding]::UTF8.GetBytes($credPayload), $null, 'CurrentUser'
  )
  [IO.File]::WriteAllBytes($credPath, $credBlob)
}

icacls $dir /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null

Write-Host "Sesión guardada: $dir\session.bin"
if ($Auto) {
  Write-Host 'Sesión renovada automáticamente.'
} else {
  Write-Host 'La contraseña quedó cifrada con DPAPI para renovar la sesión sola.'
}

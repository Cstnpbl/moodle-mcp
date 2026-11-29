$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security

$base = if ($env:MOODLE_URL) { $env:MOODLE_URL.TrimEnd('/') } else { 'https://campusvirtual.frm.utn.edu.ar' }
$user = Read-Host 'Usuario del campus'
$secure = Read-Host 'Contraseña' -AsSecureString
$pass = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
)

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

$cookies = @($session.Cookies.GetCookies([uri]$base) | ForEach-Object {
  [ordered]@{ name = $_.Name; value = $_.Value }
})
if ($cookies.Count -eq 0) { throw 'Login fallido: no se guardaron cookies.' }

$dir = Join-Path $env:LOCALAPPDATA 'moodle-mcp'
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
[IO.File]::WriteAllBytes((Join-Path $dir 'session.bin'), $blob)
icacls $dir /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null

Write-Host "Sesión guardada: $dir\session.bin"
Write-Host 'Si el campus expira la sesión, vuelve a ejecutar `npm run login`.'

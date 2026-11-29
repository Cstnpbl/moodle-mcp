param(
  [string]$Url = "https://campusvirtual.frm.utn.edu.ar"
)

$ErrorActionPreference = "Stop"

Write-Host "Se pide usuario y contraseña solo para emitir el token; no se guardan."
$user = Read-Host "Usuario Moodle"
$secure = Read-Host "Contraseña" -AsSecureString

$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$password = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)

$body = @{
  username = $user
  password = $password
  service  = "moodle_mobile_app"
}

try {
  $response = Invoke-RestMethod -Method Post -Uri "$($Url.TrimEnd('/'))/login/token.php" `
    -Body $body -ContentType "application/x-www-form-urlencoded" -TimeoutSec 30
} finally {
  $password = $null
  $body = $null
}

if (-not $response.token) {
  $code = if ($response.errorcode) { $response.errorcode } else { "sin código" }
  $msg = if ($response.error) { $response.error } else { "respuesta sin token" }
  Write-Error "No se pudo obtener el token ($code): $msg"
  exit 1
}

$dir = Join-Path $env:LOCALAPPDATA "moodle-mcp"
New-Item -ItemType Directory -Force $dir | Out-Null

$blob = [Security.Cryptography.ProtectedData]::Protect(
  [Text.Encoding]::UTF8.GetBytes($response.token), $null, "CurrentUser")
[IO.File]::WriteAllBytes((Join-Path $dir "token.bin"), $blob)

icacls $dir /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null

Write-Host "Token guardado en $dir\token.bin (cifrado para tu usuario de Windows)."

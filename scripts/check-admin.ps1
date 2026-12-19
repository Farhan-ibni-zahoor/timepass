$body = '{"pass":"SI_SECRET_PASSWORD_41P2HCEK"}'
try {
  $r = Invoke-WebRequest -Uri 'http://localhost:8098/api/admin/login' -Method POST -Body $body -ContentType 'application/json' -UseBasicParsing
  $token = ($r.Content | ConvertFrom-Json).admin
  Write-Output "TOKEN: $token"
} catch { Write-Output "LOGIN FAILED: $($_.Exception.Message)"; exit 1 }

# Fetch admin data
try {
  $r2 = Invoke-WebRequest -Uri 'http://localhost:8098/api/admin/data' -Method GET -Headers @{ 'x-admin' = $token } -UseBasicParsing
  Write-Output "DATA: $($r2.Content)"
} catch { Write-Output "DATA FAILED: $($_.Exception.Message)" }

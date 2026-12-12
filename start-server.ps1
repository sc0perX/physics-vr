param(
  [int]$Port = 8099,
  [string]$Root = ''
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($Root)) {
  $Root = Split-Path -Parent $MyInvocation.MyCommand.Path
}
$Root = [System.IO.Path]::GetFullPath($Root).TrimEnd('\')

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $Port)
$listener.Start()

Write-Host ''
Write-Host '  ФИЗИКА VR — локальный сервер' -ForegroundColor Cyan
Write-Host "  Папка: $Root" -ForegroundColor DarkGray
Write-Host ''
Write-Host "  На этом компьютере:  http://localhost:$Port/" -ForegroundColor Green
try {
  $addresses = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
    Where-Object { $_.AddressFamily -eq 'InterNetwork' -and $_.IPAddressToString -notlike '127.*' }
  foreach ($address in $addresses) {
    Write-Host "  В локальной сети:    http://$($address.IPAddressToString):$Port/" -ForegroundColor Yellow
  }
} catch { }
Write-Host ''
Write-Host '  Остановить: Ctrl+C' -ForegroundColor DarkGray
Write-Host ''

$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.htm'  = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.mjs'  = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.map'  = 'application/json; charset=utf-8'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.webp' = 'image/webp'
  '.gif'  = 'image/gif'
  '.svg'  = 'image/svg+xml'
  '.ico'  = 'image/x-icon'
  '.woff' = 'font/woff'
  '.woff2'= 'font/woff2'
  '.mp3'  = 'audio/mpeg'
  '.wav'  = 'audio/wav'
  '.glb'  = 'model/gltf-binary'
  '.gltf' = 'model/gltf+json'
  '.wasm' = 'application/wasm'
}

while ($true) {
  $client = $listener.AcceptTcpClient()
  try {
    $client.ReceiveTimeout = 5000
    $client.SendTimeout = 5000
    $stream = $client.GetStream()
    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)

    $requestLine = $reader.ReadLine()
    if ([string]::IsNullOrWhiteSpace($requestLine)) {
      $client.Close()
      continue
    }

    # дочитываем заголовки
    while ($true) {
      $headerLine = $reader.ReadLine()
      if ([string]::IsNullOrEmpty($headerLine)) { break }
    }

    $parts = $requestLine -split ' '
    $method = $parts[0]
    $rawPath = if ($parts.Length -ge 2) { $parts[1] } else { '/' }

    $rawPath = ($rawPath -split '\?')[0]
    $pathPart = [System.Uri]::UnescapeDataString($rawPath)
    if ([string]::IsNullOrEmpty($pathPart)) { $pathPart = '/' }
    if ($pathPart -eq '/') { $pathPart = '/index.html' }

    $relative = $pathPart.TrimStart('/') -replace '/', [System.IO.Path]::DirectorySeparatorChar
    $file = [System.IO.Path]::GetFullPath((Join-Path $Root $relative))

    $status = '200 OK'
    $contentType = 'application/octet-stream'
    $body = $null

    if (-not $file.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
      $status = '403 Forbidden'
      $contentType = 'text/plain; charset=utf-8'
      $body = [System.Text.Encoding]::UTF8.GetBytes('403 Forbidden')
    }
    elseif (Test-Path -LiteralPath $file -PathType Leaf) {
      $extension = [System.IO.Path]::GetExtension($file).ToLowerInvariant()
      if ($mime.ContainsKey($extension)) { $contentType = $mime[$extension] }
      $body = [System.IO.File]::ReadAllBytes($file)
    }
    else {
      $status = '404 Not Found'
      $contentType = 'text/plain; charset=utf-8'
      $body = [System.Text.Encoding]::UTF8.GetBytes('404 Not Found')
    }

    $head = "HTTP/1.1 $status`r`n" +
            "Content-Type: $contentType`r`n" +
            "Content-Length: $($body.Length)`r`n" +
            "Cache-Control: no-store, no-cache`r`n" +
            "Access-Control-Allow-Origin: *`r`n" +
            "Connection: close`r`n`r`n"
    $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)

    if ($method -ne 'HEAD') {
      $stream.Write($headBytes, 0, $headBytes.Length)
      $stream.Write($body, 0, $body.Length)
    }
    else {
      $stream.Write($headBytes, 0, $headBytes.Length)
    }
    $stream.Flush()
  }
  catch {
    # обрыв соединения — не повод падать
  }
  finally {
    try { $client.Close() } catch { }
  }
}

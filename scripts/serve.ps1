# Teraz - lokalny serwer plikow statycznych do pracy deweloperskiej.
#
# - Nasluchuje WYLACZNIE na localhost (niedostepny z sieci; bez uprawnien administratora).
# - Serwuje tylko pliki z katalogu projektu; odrzuca sciezki z ".." i ukryte (.git, .claude).
# - Bez zaleznosci: wbudowany System.Net.HttpListener z Windows PowerShell 5.1.
#
# Uzycie:  powershell -NoProfile -ExecutionPolicy RemoteSigned -File scripts\serve.ps1 [-Port 8173]
# (-ExecutionPolicy RemoteSigned dotyczy tylko tego jednego procesu i nie zmienia ustawien systemu.
#  Pozwala uruchomic lokalny skrypt, blokuje niepodpisane skrypty pobrane z internetu.
#  Jesli polityka systemowa juz na to pozwala, flage mozna pominac.)
# Na Ubuntu odpowiednikiem jest dowolny serwer statyczny na 127.0.0.1, np. python3 -m http.server -b 127.0.0.1.

param(
  [int]$Port = 8173,
  [string]$Root = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
$rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\')

$types = @{
  '.html' = 'text/html; charset=utf-8'
  '.js' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.webmanifest' = 'application/manifest+json'
  '.svg' = 'image/svg+xml'
  '.png' = 'image/png'
  '.ico' = 'image/x-icon'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Teraz: http://localhost:$Port/app/   testy: http://localhost:$Port/tests/   (tylko ten komputer, Ctrl+C konczy)"

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
      $res.Headers['Cache-Control'] = 'no-store'
      $res.Headers['X-Content-Type-Options'] = 'nosniff'
      $res.Headers['Referrer-Policy'] = 'no-referrer'

      if ($req.HttpMethod -ne 'GET' -and $req.HttpMethod -ne 'HEAD') { $res.StatusCode = 405; continue }

      $rel = [Uri]::UnescapeDataString($req.Url.AbsolutePath).TrimStart('/')
      if ($rel -eq '') { $res.Redirect('/app/'); continue }

      $segments = $rel -split '[\\/]'
      if ($segments | Where-Object { $_ -eq '..' -or $_.StartsWith('.') }) { $res.StatusCode = 404; continue }

      $path = [IO.Path]::GetFullPath((Join-Path $rootFull $rel))
      if (-not $path.StartsWith($rootFull + '\', [StringComparison]::OrdinalIgnoreCase)) { $res.StatusCode = 404; continue }

      if (Test-Path -LiteralPath $path -PathType Container) {
        if (-not $req.Url.AbsolutePath.EndsWith('/')) { $res.Redirect($req.Url.AbsolutePath + '/'); continue }
        $path = Join-Path $path 'index.html'
      }
      if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { $res.StatusCode = 404; continue }

      $ext = [IO.Path]::GetExtension($path).ToLowerInvariant()
      if (-not $types.ContainsKey($ext)) { $res.StatusCode = 404; continue }

      $bytes = [IO.File]::ReadAllBytes($path)
      $res.ContentType = $types[$ext]
      $res.ContentLength64 = $bytes.Length
      if ($req.HttpMethod -eq 'GET') { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
    } catch {
      $res.StatusCode = 500
    } finally {
      $res.Close()
      Write-Host ("{0} {1} {2}" -f $req.HttpMethod, $req.Url.AbsolutePath, $res.StatusCode)
    }
  }
} finally {
  $listener.Stop()
}

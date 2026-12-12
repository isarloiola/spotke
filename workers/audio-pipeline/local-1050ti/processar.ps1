# Spotke - separacao em massa (voz x instrumental) para GTX 1050 Ti
# Uso: .\processar.ps1 [-Entrada .\entrada] [-Saida .\saida]
param(
  [string]$Entrada = "",
  [string]$Saida = ""
)

$ErrorActionPreference = "Continue"
$base = if ($PSScriptRoot) { $PSScriptRoot } else { $PWD.Path }
if (-not $Entrada) { $Entrada = Join-Path $base "entrada" }
if (-not $Saida) { $Saida = Join-Path $base "saida" }
New-Item -ItemType Directory -Force $Entrada, $Saida | Out-Null

if (-not (Get-Command audio-separator -ErrorAction SilentlyContinue)) {
  Write-Host "[erro] audio-separator nao encontrado. Ative o .venv (.\.venv\Scripts\Activate.ps1) e confira a instalacao no README.md."
  exit 1
}

# DLLs do PyTorch (cuDNN) visiveis para o ONNX Runtime
$torchLib = Join-Path $base ".venv\Lib\site-packages\torch\lib"
if (Test-Path $torchLib) { $env:PATH = "$torchLib;$env:PATH" }

# Nao usar Get-ChildItem -Include sem -Recurse/curinga no caminho: ele
# retorna vazio em silencio. Filtrar pela extensao e o caminho seguro.
$exts = @(".mp3", ".wav", ".flac", ".m4a", ".ogg")
$arquivos = @(Get-ChildItem -LiteralPath $Entrada -File |
  Where-Object { $exts -contains $_.Extension.ToLowerInvariant() } |
  Sort-Object Name)
if ($arquivos.Count -eq 0) {
  Write-Host "Nada em $Entrada - jogue os MP3/WAV la e rode de novo."
  exit
}

$ok = 0; $puladas = 0; $falhas = 0
foreach ($arq in $arquivos) {
  $destino = Join-Path $Saida $arq.BaseName
  $existentes = @()
  if (Test-Path $destino) {
    $existentes = @(Get-ChildItem -LiteralPath $destino -File -ErrorAction SilentlyContinue |
      Where-Object { @(".flac", ".wav", ".mp3") -contains $_.Extension.ToLowerInvariant() })
  }
  # So pula se os dois stems ja existem; resultado parcial roda de novo.
  if ($existentes.Count -ge 2) {
    Write-Host "[pula] $($arq.Name) ja processada"
    $puladas++
    continue
  }
  New-Item -ItemType Directory -Force $destino | Out-Null
  Write-Host "[separa] $($arq.Name)"
  audio-separator $arq.FullName `
    --model_filename UVR-MDX-NET-Inst_HQ_3.onnx `
    --output_format FLAC `
    --output_dir $destino `
    --mdx_segment_size 256 `
    --mdx_batch_size 1 `
    --mdx_overlap 0.25
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[erro] $($arq.Name) - veja o log acima (se for memoria, tente segment 128)"
    $falhas++
  } else {
    $ok++
  }
}
Write-Host "Fim. Separadas: $ok | Puladas: $puladas | Falhas: $falhas | Resultados em $Saida"

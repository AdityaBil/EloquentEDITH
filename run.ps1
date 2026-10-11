# run.ps1
# ========================================================
# One-click launcher for the C2 Writing Assistant
# - Creates .venv if missing
# - Installs / syncs all requirements into .venv
# - Launches the Streamlit app
# ========================================================

$ProjectRoot = $PSScriptRoot

# -- 1. Locate or create the virtual environment ---------
$VenvDir = Join-Path $ProjectRoot ".venv"
$VenvPy  = Join-Path $VenvDir "Scripts\python.exe"

if (-not (Test-Path $VenvPy)) {
    Write-Host "Creating virtual environment..." -ForegroundColor Cyan
    python -m venv $VenvDir
    if ($LASTEXITCODE -ne 0) {
        Write-Host "ERROR: Failed to create .venv. Make sure Python is installed." -ForegroundColor Red
        exit 1
    }
}

# -- 2. Install / sync requirements using venv Python ----
Write-Host "Checking / installing dependencies..." -ForegroundColor Cyan
& $VenvPy -m pip install --upgrade pip --quiet --no-warn-script-location
& $VenvPy -m pip install -r (Join-Path $ProjectRoot "requirements.txt") --quiet --no-warn-script-location

Write-Host "All dependencies ready." -ForegroundColor Green

# -- 3. Launch Streamlit using the venv Streamlit --------
try {
    Get-NetTCPConnection -LocalPort 8501 -State Listen -ErrorAction Stop | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
} catch {}
Write-Host "Starting app at http://localhost:8501 ..." -ForegroundColor Cyan
& $VenvPy -m streamlit run (Join-Path $ProjectRoot "app.py")

@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js LTS no esta instalado. & pause & exit /b 1)
if not exist node_modules (echo Instalando dependencias de QRayo... & call npm install || (pause & exit /b 1))
echo.
echo Iniciando QRayo en http://localhost:5173
echo Para la camara del telefono, publica la app por HTTPS y preparala antes del uso sin conexion.
echo.
call npm run dev
pause

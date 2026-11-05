@echo off
rem Lance l'application en mode developpement (fenetre desktop + rechargement a chaud du front).
rem Usage : dev.cmd
set "PATH=%PATH%;%USERPROFILE%\.cargo\bin;C:\Program Files\nodejs"
cd /d "%~dp0"
if not exist node_modules call npm install
npm run tauri dev

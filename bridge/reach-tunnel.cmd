@echo off
rem Persistent reverse tunnel: exposes this PC's bridge as 127.0.0.1:47832 on the REACH server.
rem Auto-reconnects forever. Safe to run multiple times (ssh exits if port is taken).
:loop
ssh -N -R 127.0.0.1:47832:127.0.0.1:47832 -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -o IdentitiesOnly=yes -i "%USERPROFILE%\.ssh\id_ed25519_server_setup_20261015" alpine@192.102.139.28
timeout /t 10 /nobreak >nul
goto loop

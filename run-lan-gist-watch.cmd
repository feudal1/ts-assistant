@echo off
cd /d %~dp0
node scripts\sync-lan-gist.mjs --watch

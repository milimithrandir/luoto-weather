import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
if (!existsSync('index.html')) await import('./build.mjs')
const mac = process.platform === 'darwin'
const target = resolve(mac && existsSync('Luoto.app/Contents/MacOS/Luoto') ? 'Luoto.app' : 'index.html')
if (process.platform === 'win32') execFileSync('explorer.exe', [target])
else execFileSync(mac ? 'open' : 'xdg-open', [target])

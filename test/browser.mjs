import { chromium } from 'playwright-core'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const url = pathToFileURL(resolve('index.html')).href
export const launch = () =>
  chromium.launch({
    headless: true,
    executablePath: [
      process.env.CHROME_BIN,
      ...(existsSync(chromium.executablePath())
        ? []
        : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium']),
    ].find((path) => path && existsSync(path)),
  })

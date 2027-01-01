import { readFile, writeFile, mkdir, copyFile, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve, dirname } from 'node:path'
import sharp from 'sharp'

if (process.platform !== 'darwin')
  throw Error('The native build requires macOS and the Apple command line tools.')
const run = (bin, args) => execFileSync(bin, args, { stdio: 'inherit' })
const dir = resolve('.cache/build')
const app = 'Luoto.app'
const mac = app + '/Contents/MacOS',
  resources = app + '/Contents/Resources'
const icons = dir + '/Luoto.iconset'
await Promise.all([mac, resources, icons, 'artifacts'].map((path) => mkdir(path, { recursive: true })))
const args = [
  '-swift-version',
  '5',
  '-parse-as-library',
  '-O',
  '-framework',
  'AppKit',
  '-framework',
  'WebKit',
]
const swift = execFileSync('xcrun', ['--find', 'swiftc'], { encoding: 'utf8' }).trim()
const headers = resolve(dirname(swift), '../include/swift')
// Some Command Line Tools upgrades leave two identical SwiftBridging modules.
// Limit the workaround to this compiler invocation. Never change the SDK.
if (existsSync(headers + '/module.modulemap') && existsSync(headers + '/bridging.modulemap')) {
  const maps = await Promise.all(
    ['module', 'bridging'].map((name) => readFile(headers + '/' + name + '.modulemap', 'utf8')),
  )
  if (maps.every((m) => m.includes('module SwiftBridging'))) {
    const empty = dir + '/empty.modulemap',
      overlay = dir + '/swift-overlay.json'
    await writeFile(empty, '')
    await writeFile(
      overlay,
      JSON.stringify({
        version: 0,
        'case-sensitive': false,
        roots: [{ type: 'file', name: headers + '/module.modulemap', 'external-contents': empty }],
      }),
    )
    args.push('-vfsoverlay', overlay)
  }
}
const exportTest = dir + '/check-csv'
run('xcrun', [
  '--sdk',
  'macosx',
  'swiftc',
  ...args,
  'mac/CSVExport.swift',
  'test/CSVExportTests.swift',
  '-o',
  exportTest,
])
run(exportTest, [])
const archs =
  process.env.UNIVERSAL === '1' ? ['arm64', 'x86_64'] : [process.arch === 'x64' ? 'x86_64' : process.arch]
for (const arch of archs) {
  run('xcrun', [
    '--sdk',
    'macosx',
    'swiftc',
    ...args,
    '-target',
    arch + '-apple-macosx14.5',
    'mac/Luoto.swift',
    'mac/CSVExport.swift',
    '-o',
    dir + '/Luoto-' + arch,
  ])
}
if (archs.length === 1) await copyFile(dir + '/Luoto-' + archs[0], mac + '/Luoto')
else run('lipo', ['-create', ...archs.map((arch) => dir + '/Luoto-' + arch), '-output', mac + '/Luoto'])
await copyFile('mac/Info.plist', app + '/Contents/Info.plist')
await copyFile('index.html', resources + '/index.html')
for (const size of [16, 32, 128, 256, 512])
  for (const scale of [1, 2]) {
    const n = size * scale
    await sharp('mac/icon.svg')
      .resize(n, n)
      .png()
      .toFile(`${icons}/icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`)
  }
run('iconutil', ['-c', 'icns', icons, '-o', resources + '/Luoto.icns'])
run('plutil', ['-lint', app + '/Contents/Info.plist'])
run('codesign', ['--force', '--sign', '-', app])
run('codesign', ['--verify', '--deep', '--strict', app])
const compressed = 'artifacts/Luoto-mac.zip'
await rm(compressed, { force: true })
run('ditto', ['-c', '-k', '--norsrc', '--noextattr', '--keepParent', app, compressed])
// Check the exact archive a reader will extract. Do not copy extended
// attributes, resource-fork sidecars or machine-specific metadata.
const temporary = await mkdtemp(dir + '/verify-')
try {
  run('ditto', ['-x', '-k', compressed, temporary])
  const restored = temporary + '/' + app
  run('codesign', ['--verify', '--deep', '--strict', restored])
  run('lipo', [restored + '/Contents/MacOS/Luoto', '-verify_arch', ...archs])
  run('cmp', [restored + '/Contents/Resources/index.html', 'index.html'])
} finally {
  await rm(temporary, { recursive: true, force: true })
}
await copyFile('index.html', 'artifacts/Luoto.html')
const checks = []
for (const file of ['Luoto.html', 'Luoto-mac.zip']) {
  const value = createHash('sha256')
    .update(await readFile('artifacts/' + file))
    .digest('hex')
  checks.push(value + '  ' + file)
}
await writeFile('artifacts/Luoto.sha256', checks.join('\n') + '\n')
console.log('Packaged ' + app + ' and ' + compressed + ' for ' + archs.join(', '))

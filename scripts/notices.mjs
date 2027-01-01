// Include complete dependency notices in the standalone file and Mac bundle.
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'

const read = (path) => readFile(path, 'utf8')
export async function makeNotices() {
  const { packages } = JSON.parse(await read('package-lock.json'))
  const sections = [
    'Luoto · third-party software notices\n\nOriginal copyright notices and licences for the bundled code and font follow. See DATA.md for data credits.',
  ]
  for (const [path, item] of Object.entries(packages)) {
    if (!path || item.dev || item.devOptional || item.peer) continue
    const name = path.split('node_modules/').pop()
    const files = await readdir(path)
    const licence = files.find((v) => /^(?:licen[sc]e|copying|copyright)(?:\.(txt|md))?$/i.test(v))
    let body
    if (licence) body = await read(path + '/' + licence)
    else if (name === '@nodable/entities') body = await read('docs/licenses/nodable-entities.txt')
    else if (name === 'lerc') {
      const notice = (await read(path + '/LercDecode.js')).split('/*')[2].split('*/')[0].trim()
      body = notice + '\n\n' + (await read('node_modules/web-worker/LICENSE'))
    } else throw Error('No bundled notice found for ' + basename(path))
    sections.push(
      name +
        ' ' +
        item.version +
        '\n\n' +
        body
          .trim()
          .replace(/\r\n/g, '\n')
          .replace(/[ \t]+$/gm, ''),
    )
  }
  const text = sections.join('\n\n' + '='.repeat(72) + '\n\n') + '\n'
  await writeFile('THIRD_PARTY_NOTICES.txt', text)
  return text
}
if (import.meta.main) await makeNotices()

// Readers for the simple unquoted, UTF-8 ledgers used in the offline checks.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'

export const hash = (data) => createHash('sha256').update(data).digest('hex')

export function archive(dir) {
  function raw(name) {
    const source = readFileSync(join(dir, name))
    return name.endsWith('.gz') ? gunzipSync(source) : source
  }
  function csv(name) {
    // These ledgers contain only identifiers, timestamps and numbers.
    const [header, ...body] = raw(name).toString().trimEnd().split('\n')
    const cols = header.split(',')
    assert.equal(new Set(cols).size, cols.length)
    return body.map((text) => {
      const v = text.split(',')
      assert.equal(v.length, cols.length, name)
      assert.ok(!text.includes('"'))
      return Object.fromEntries(cols.map((k, j) => [k, v[j]]))
    })
  }
  function seal(name, expected, files, root = dir) {
    const bytes = raw(name)
    assert.equal(hash(bytes), expected, name)
    const rows = bytes
      .toString()
      .trimEnd()
      .split('\n')
      .map((l) => l.split('  '))
    if (files)
      assert.deepEqual(
        rows.map((x) => x[1]),
        files,
      )
    for (const [checksum, path] of rows) assert.equal(hash(readFileSync(join(root, path))), checksum, path)
  }
  return { raw, csv, seal }
}

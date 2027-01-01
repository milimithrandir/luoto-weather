// All supplemental checks use the same pairs. See docs/robustness-plan.md.
// No product code, fitting routines or forecast downloads are needed.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { readFile, writeFile } from 'node:fs/promises'

const dir = 'artifacts/evaluation/archives/'
const bytes = gunzipSync(await readFile(dir + 'met-pairs.csv.gz'))
assert.equal(
  createHash('sha256').update(bytes).digest('hex'),
  '17c0c66e7deedeb33c542c5ea423076c87ecc75a33f5a8cc576242d61fd95474',
)
const [head, ...lines] = bytes.toString().trimEnd().split('\n')
const cols = head.split(',')
const records = lines.map((line) => {
  const bits = line.split(',')
  assert.equal(bits.length, cols.length)
  return Object.fromEntries(cols.map((c, i) => [c, bits[i]]))
})
assert.equal(records.length, 4032)
const cutoffs = [...new Set(records.map((r) => r.cutoff))].map(Date.parse)
assert.equal(cutoffs.length, 84)
const pairs = records
  .filter((r) => r.reason === 'eligible')
  .map((r) => {
    const values = [r.luoto_temp, r.met, r.temp]
    assert.ok(values.every((x) => x !== '' && Number.isFinite(+x)))
    const [a, b, y] = values.map(Number)
    const issue = Date.parse(r.cutoff),
      valid = Date.parse(r.valid)
    assert.ok(valid > issue)
    return { a, b, y, issue, valid, week: +r.week }
  })
assert.equal(pairs.length, 3884)
const average = (v) => v.reduce((sum, n) => sum + n, 0) / v.length
const median = (v) => {
  const sorted = v.toSorted((a, b) => a - b)
  return (sorted[Math.floor((v.length - 1) / 2)] + sorted[Math.floor(v.length / 2)]) / 2
}
const round = (v, k) => (Math.sign(v) * Math.round(Math.abs(v) * k)) / k
assert.deepEqual(
  [-0.5, 0.5, -1.5, 1.5].map((x) => round(x, 1)),
  [-1, 1, -2, 2],
)
assert.deepEqual(
  [-0.15, 0.15, -1.25, 1.25].map((x) => round(x, 10)),
  [-0.2, 0.2, -1.3, 1.3],
)
const groupBy = (rows, k) => Array.from(Map.groupBy(rows, (row) => row[k]).values())
const table = []
const errors = (values) => values.map(({ a, b, y }) => [Math.abs(a - y), Math.abs(b - y)])
function save(test, units, rows) {
  const a = average(rows.map((v) => v[0])),
    b = average(rows.map((v) => v[1]))
  const closer = rows.filter((v) => v[0] < v[1] - 1e-10).length
  const ref = rows.filter((v) => v[1] < v[0] - 1e-10).length
  table.push({
    test,
    units,
    n: rows.length,
    luoto_mae: a,
    met_mae: b,
    met_minus_luoto: b - a,
    luoto_closer: closer,
    met_closer: ref,
    ties: rows.length - closer - ref,
  })
}
const record = (test, rows) => save(test, 'forecast', errors(rows))
record('unchanged', pairs)
record(
  'both_0.1C',
  pairs.map((r) => ({ ...r, a: round(r.a, 10), b: round(r.b, 10) })),
)
record(
  'both_1C',
  pairs.map((r) => ({ ...r, a: round(r.a, 1), b: round(r.b, 1) })),
)
record(
  'only_luoto_1C',
  pairs.map((r) => ({ ...r, a: round(r.a, 1) })),
)
function groupedErrors(groups) {
  return groups.map((g) => {
    const v = errors(g)
    return [average(v.map((x) => x[0])), average(v.map((x) => x[1]))]
  })
}
const grouped = groupBy(pairs, 'valid')
assert.equal(grouped.length, 1966)
save('one_vote_per_hour', 'hour', groupedErrors(grouped))
for (const offset of [1, -1]) {
  const order = grouped.map((g) => g.toSorted((x, y) => offset * (x.issue - y.issue))[0])
  record(offset === 1 ? 'oldest_per_hour' : 'newest_per_hour', order)
}
for (const phase of [0, 1]) {
  const subset = pairs.filter((r) => cutoffs.indexOf(r.issue) % 2 === phase)
  assert.equal(new Set(subset.map((r) => r.valid)).size, subset.length)
  record('alternate_from_oct_' + (1 + phase), subset)
}
save('one_vote_per_issue', 'day', groupedErrors(groupBy(pairs, 'issue')))
for (let week = 1; week <= 12; week++)
  record(
    'omit_week_' + week,
    pairs.filter((r) => r.week !== week),
  )

const day = 86400000
const offsets = cutoffs.map((t) => {
  const prior = pairs.filter((r) => r.issue >= t - 14 * day && r.issue < t && r.valid <= t - day)
  const last = prior.length ? Math.max(...prior.map((r) => r.valid)) : undefined
  assert.ok(!last || last <= t - day)
  const correction = (field) => (prior.length < 48 ? 0 : median(prior.map((r) => r.y - r[field])))
  return {
    cutoff: new Date(t).toISOString(),
    latest_allowed: new Date(t - day).toISOString(),
    latest_used: last ? new Date(last).toISOString() : '',
    n: prior.length,
    luoto_add_c: correction('a'),
    met_add_c: correction('b'),
  }
})
const adjusted = pairs.map((r) => {
  const f = offsets[cutoffs.indexOf(r.issue)]
  return { ...r, raw: r.a, a: r.a + f.luoto_add_c, b: r.b + f.met_add_c, prior: f.n }
})
for (const data of [adjusted, adjusted.filter((r) => r.prior >= 48)]) {
  const tag = data === adjusted ? '_all' : '_with_history'
  record(
    'met_adjusted' + tag,
    data.map((r) => ({ ...r, a: r.raw })),
  )
  record('both_adjusted' + tag, data)
}
const freezing = ['a', 'b'].map((key) => {
  let hit = 0,
    falseAlarm = 0,
    miss = 0,
    correctNegative = 0
  for (const r of pairs) {
    if (r.y < 0) {
      if (r[key] < 0) hit++
      else miss++
    } else if (r[key] < 0) falseAlarm++
    else correctNegative++
  }
  assert.equal(hit + falseAlarm + miss + correctNegative, pairs.length)
  return {
    forecast: key === 'a' ? 'luoto' : 'met',
    hit,
    false_alarm: falseAlarm,
    miss,
    correct_negative: correctNegative,
    csi: hit / (hit + falseAlarm + miss),
    miss_rate: miss / (hit + miss),
  }
})
assert.equal(freezing[0].hit + freezing[0].miss, freezing[1].hit + freezing[1].miss)
assert.equal(table.length, 26)
for (const [file, rows] of [
  ['robustness', table],
  ['offsets', offsets],
  ['freezing', freezing],
]) {
  const header = Object.keys(rows[0])
  const csv =
    [
      header.join(','),
      ...rows.map((row) =>
        header
          .map((k) => {
            const value = row[k]
            if (typeof value === 'number') assert.ok(Number.isFinite(value))
            return typeof value === 'number' && !Number.isInteger(value) ? value.toFixed(8) : value
          })
          .join(','),
      ),
    ].join('\n') + '\n'
  const path = dir + file + '.csv'
  if (process.argv.includes('--write')) await writeFile(path, csv, { flag: 'wx' })
  else assert.equal(await readFile(path, 'utf8'), csv)
}
console.log(
  'Reproduced',
  table.length,
  'sensitivity rows,',
  offsets.length,
  'rolling offsets and two freezing-event summaries.',
)

const selected = ['unchanged', 'both_0.1C', 'both_1C', 'one_vote_per_hour', 'one_vote_per_issue']
const secondary =
  JSON.stringify(
    {
      displays: selected.map((test) => {
        const row = table.find((v) => v.test === test)
        return { test, luoto: row.luoto_mae, met: row.met_mae }
      }),
      freezing,
    },
    null,
    2,
  ) + '\n'
const dest = 'src/data/sensitivity.json'
if (process.argv.includes('--display') || process.argv.includes('--write'))
  await writeFile(dest, secondary, { flag: 'wx' })
else assert.equal(await readFile(dest, 'utf8'), secondary)

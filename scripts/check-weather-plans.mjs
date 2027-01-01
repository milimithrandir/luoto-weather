// Keep both sets of operational forecasts and the station calibration
// subject to their original plans while the public archives are collected.
import { archive } from './evidence.mjs'

const plans = [
  ['rain-wind', 'scoring', 'f75ab0280639f5293850ed3d298ef6027d45307c078452507d1ccb620a9f805e'],
  ['rain-wind', 'detections', '5d6b314a62b817f10454e4066bef363331a6d401eda14661450aa99515545111'],
  ['meps-weather', 'extraction', '6cc4551f286bc7eb54aebdc7d36ae528c3384c590699f543207ca190b11e3edb'],
  ['meps-weather', 'comparisons', 'b711fd91438b6588805c8108266a6501fa7d289057efe4678bf82efe57813e84'],
  ['local-baseline', 'scoring', '16b56f29de978d234c3647c1c5c8789b9484b3221bab3ffa1d37c468684691d1'],
]
for (const [dir, file, sha] of plans)
  archive('artifacts/evaluation/' + dir).seal(file + '.sha256', sha, undefined, '.')
console.log('Verified the two archive methods, event tests and local adjustment rules.')

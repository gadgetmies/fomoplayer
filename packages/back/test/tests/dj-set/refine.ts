import assert = require('assert')
import { test } from 'cascade-test'
import { internals } from '../../../scripts/dj-set/lib/refine'

const { bestTempo, log10PoissonTail, placementsOf } = internals

// Only the settings these functions read are given
const PARAMS = {
  tempoSearch: 0.02,
  tempoStep: 0.001,
  bucketSeconds: 0.5,
  segmentMin: 4,
  maxTempoDeviation: 0.08,
  placementShare: 0.25,
  placementSeparationSeconds: 1,
  maxPlacements: 4,
} as Parameters<typeof bestTempo>[2]

// One matched pair per set fingerprint i at set time s, preview time p.
const pairsAlong = ({
  from,
  to,
  step = 0.25,
  tempo,
  offset,
  startIndex = 0,
}: {
  from: number
  to: number
  step?: number
  tempo: number
  offset: number
  startIndex?: number
}) => {
  const pairs: { i: number; s: number; p: number }[] = []
  let i = startIndex
  for (let s = from; s < to; s += step) pairs.push({ i: i++, s, p: tempo * s + offset })
  return pairs
}

test({
  'finds the tempo of a stretched play': () => {
    const pairs = pairsAlong({ from: 600, to: 660, tempo: 1.047, offset: -600 })
    const best = bestTempo(pairs, 1.04, PARAMS)
    assert(Math.abs(best.tempoFactor - 1.047) <= 0.0015, `tempo ${best.tempoFactor}`)
    assert(best.score >= 0.9 * pairs.length, `score ${best.score} of ${pairs.length}`)
  },

  'sums the segments of a play split by a beat jump': () => {
    // Same tempo, the offset jumps by 8 s halfway through.
    const first = pairsAlong({ from: 100, to: 130, tempo: 1.02, offset: -60 })
    const second = pairsAlong({ from: 130, to: 160, tempo: 1.02, offset: -52, startIndex: first.length })
    const best = bestTempo([...first, ...second], 1.02, PARAMS)
    assert.strictEqual(best.segments.length, 2)
    assert(best.score >= 0.9 * (first.length + second.length))
  },

  'counts a loop repeating in the preview only once': () => {
    // Every set fingerprint matches the preview once per 2-second loop
    // repetition: many offsets, all covering the same set time.
    const pairs = []
    let i = 0
    for (let s = 200; s < 230; s += 0.25) {
      for (let rep = 0; rep < 10; rep++) pairs.push({ i, s, p: s - 180 + rep * 2 })
      i++
    }
    const best = bestTempo(pairs, 1, PARAMS)
    assert.strictEqual(best.segments.length, 1)
    assert(best.score <= i, `score ${best.score} counts more fingerprints than exist (${i})`)
  },

  'Poisson tail: rare peaks are significant, expected ones are not': () => {
    assert(log10PoissonTail(30, 0.5) < -30)
    assert(log10PoissonTail(1, 2) > -0.1)
    assert.strictEqual(log10PoissonTail(0, 1), 0)
    // No underflow to −Infinity for very strong peaks.
    assert(Number.isFinite(log10PoissonTail(500, 0.1)))
  },

  'reports the fine offset the pairs agree on, not the bucket centre': () => {
    // True offset 30.02 s sits at a 0.5 s bucket edge: the bucket centre is
    // 30.25 s, the median residual is the offset itself.
    const pairs = pairsAlong({ from: 0, to: 60, tempo: 1.0, offset: 30.02 })
    const best = bestTempo(pairs, 1.0, PARAMS)
    assert(Math.abs(best.segments[0].fineOffsetSeconds - 30.02) < 0.01, `fine ${best.segments[0].fineOffsetSeconds}`)
    assert(Math.abs(best.segments[0].offsetSeconds - 30.02) > 0.2, `bucket ${best.segments[0].offsetSeconds}`)
  },

  'lists both placements of a track that repeats a section': () => {
    // The same 30 s of set time matches the preview at two offsets 110 s
    // apart (a repeated section), the second slightly weaker.
    const strong = pairsAlong({ from: 100, to: 130, tempo: 1.0, offset: 70 })
    const weak = pairsAlong({ from: 100, to: 130, step: 0.36, tempo: 1.0, offset: -40, startIndex: 1000 })
    const placements = placementsOf([...strong, ...weak], 1.0, PARAMS)
    assert.strictEqual(placements.length, 2)
    assert(placements[0].count > placements[1].count)
    assert(Math.abs(placements[0].fineAnchorSeconds + 70) < 0.01, `first ${placements[0].fineAnchorSeconds}`)
    assert(Math.abs(placements[1].fineAnchorSeconds - 40) < 0.01, `second ${placements[1].fineAnchorSeconds}`)
  },

  'leaves out placements far weaker than the strongest and merges neighbours': () => {
    const strong = pairsAlong({ from: 100, to: 130, tempo: 1.0, offset: 70 })
    const stray = pairsAlong({ from: 100, to: 102, tempo: 1.0, offset: -40, startIndex: 1000 })
    assert.strictEqual(placementsOf([...strong, ...stray], 1.0, PARAMS).length, 1)
    // Both bucket phases see the same cluster: one placement, not two.
    assert.strictEqual(placementsOf(strong, 1.0, PARAMS).length, 1)
  },
})

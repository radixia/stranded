// npx tsx tests/roadmap-measure.ts FEATURES CHECK_SECONDS LANES[,LANES] FAILING_PERCENT[,PERCENT] [ROUNDS] [BATCH] [AGENTS]
// Times landing with simulated agents and a check that sleeps. It says nothing about models or real checks.
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from '../src/git.js'
import { sha256 } from '../src/roadmap/model.js'
import { but, events, everyTipPassed, one, product, start } from './roadmap-setup.js'

const [count, seconds, lanes, failing, rounds = '1', batch = '8', agents = '16'] = process.argv.slice(2)
const list = (text: string) => text.split(',').map(Number)
// The same features fail in every run of a round, spread over the queue by a hash. Exactly the given share.
const bad = (percent: number, round: number) => new Set(
  Array.from({ length: Number(count) }, (_, i) => 'f' + i)
    .sort((a, b) => sha256(round + a).localeCompare(sha256(round + b)))
    .slice(0, Math.round((Number(count) * percent) / 100)),
)
for (const percent of list(failing))
  for (let round = 1; round <= Number(rounds); round++)
    for (const n of list(lanes))
      await product(async (s) => {
        const broken = bad(percent, round)
        Object.assign(s.settings, { lanes: n, batch: Number(batch), agents: Number(agents), checks: 8, developer: [['true']] })
        // Only the combined check notices a broken feature. Its developer corrects it once told.
        s.settings.landing = [['sh', '-c', 'sleep ' + seconds + '; ! ls broken-* 2>/dev/null']]
        const worker = but('developer', async (role, route, cwd, prompt, features, normal) => {
          const answer = await normal(role, route, cwd, prompt, features)
          const mark = join(cwd, 'broken-' + features[0])
          if (prompt.includes('not accepted')) rmSync(mark, { force: true })
          else if (broken.has(features[0])) writeFileSync(mark, '')
          return answer
        })
        const engine = await start(s, Array.from({ length: Number(count) }, (_, i) => one('f' + i)), { worker })
        const r = await engine.run()
        assert.equal(r.landed, Number(count), r.detail)
        const journal = events(s, r.run)
        assert.equal((await everyTipPassed(s.repo, r.branch, journal)).at(-1), await git(s.repo, 'rev-parse', r.branch))
        const reviews = journal.filter((e) => e.type === 'step.started' && e.role === 'reviewer').length
        const first = journal.find((e) => e.type === 'feature.queued')!.at
        const last = journal.filter((e) => e.type === 'landing.landed').at(-1)!.at
        console.log(JSON.stringify({
          percent, round, lanes: n, seconds: +(r.elapsedMs / 1000).toFixed(1), landingSeconds: +((last - first) / 1000).toFixed(1),
          landings: r.landings, splits: r.splits, returns: r.returns, checks: r.landingChecks, discarded: r.discardedChecks,
          landingReviews: reviews - Number(count) - r.returns, discardedReviews: r.discardedReviews,
          queueMedian: +(r.queue.medianMs / 1000).toFixed(1), queueP90: +(r.queue.p90Ms / 1000).toFixed(1),
        }))
      })

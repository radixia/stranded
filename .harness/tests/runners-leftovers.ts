// A controller with one headless step, for runners-leftovers.test.ts to stop in the middle.
import { runStep } from '../src/runner.js'

const spec = { runner: 'headless' as const, cli: 'codex' as const, model: 'gpt-5.4' }
await runStep({ accounts: {}, session: 'test' }, { label: 'a', spec, writable: true }, process.argv[2], 'x')

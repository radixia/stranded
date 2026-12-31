// Node's own JUnit report leaves out the file, so equal names in two files would look like one test.
import { relative } from 'node:path'

export default async function* report(source) {
  const files = new Map()
  const names = new Map()
  for await (const { type, data } of source) {
    if (!data?.file) continue
    const path = names.get(data.file) ?? []
    if (type === 'test:start') {
      path.length = data.nesting
      path[data.nesting] = data.name
      names.set(data.file, path)
    }
    if (type !== 'test:pass' && type !== 'test:fail') continue
    // A file that ends without running a test is reported as a test itself.
    if (data.details?.type === 'suite' || data.name === relative(process.cwd(), data.file) || data.name === data.file) continue
    const status = type === 'test:fail' ? 'failed' : data.skip !== undefined || data.todo !== undefined ? 'skipped' : 'passed'
    const tests = files.get(data.file) ?? []
    tests.push({ fullName: [...path.slice(0, data.nesting), data.name].join(' > '), status })
    files.set(data.file, tests)
  }
  yield JSON.stringify({ testResults: [...files].map(([name, assertionResults]) => ({ name, assertionResults })) })
}

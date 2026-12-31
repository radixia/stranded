// The files of one sample feature, matching the kinds in src/roadmap/simulate.ts.
const imports = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\n"
export const priceSample: [string, string][] = [
  ['src/price.mjs', "export const cents = (euro) => ({ amount: euro * 100, currency: 'EUR' })\n"],
  ['test/price.test.mjs', imports + "import { cents } from '../src/price.mjs'\ntest('price', () => assert.equal(cents(2).amount, 200))\n"],
]
export function sample(name: string, price: string, index: string): [string, string][] {
  const id = name.replaceAll('-', '_')
  const expected = 100 + name.length
  const body = name.startsWith('uses')
    ? "import { cents } from './price.mjs'\nexport const " + id + ' = () => cents(1)' + (price.includes('amount') ? '.amount' : '') +
      ' + ' + name.length + '\n'
    : 'export const ' + id + ' = () => ' + expected + '\n'
  const files: [string, string][] = [
    ['src/' + name + '.mjs', body],
    ['test/' + name + '.test.mjs',
      imports + 'import { ' + id + " } from '../src/" + name + ".mjs'\ntest('" + name + "', () => assert.equal(" + id + '(), ' + expected + '))\n'],
  ]
  const line = "export * from './" + name + ".mjs'\n"
  // Keep both sides of a conflict in the shared index. Tool output loses its last line end.
  const merged = index.replace(/^(?:<{7}|={7}|>{7}).*(?:\n|$)/gm, '')
  if (merged !== index || (name.startsWith('shares') && !index.includes(line.trim())))
    files.push(['src/index.mjs', merged.trimEnd() + '\n' + (name.startsWith('shares') && !merged.includes(line.trim()) ? line : '')])
  return files
}

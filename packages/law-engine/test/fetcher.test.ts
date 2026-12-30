import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { CutoffError, isOriginal, Normattiva } from '../src/fetcher.ts';

// A stand-in for the site. Like the real one, it answers for the page the session opened last, whatever date the request asks for.
const SITE = `#!/usr/bin/env node
const { readFileSync, writeFileSync, existsSync } = require('node:fs'), { join } = require('node:path');
const url = process.argv.at(-1), at = n => join(process.env.FAKE_SITE, n), read = n => existsSync(at(n)) ? readFileSync(at(n), 'utf8') : '';
const page = 'dataPubblicazioneGazzetta=2020-01-01&codiceRedazionale=20G00001 codiceRedaz';
if (url.includes('caricaAKN')) {
  const s = read('session'), kind = s === 'originale' ? 'ORIGINAL' : 'CONSOLIDATED/' + s;
  process.stdout.write(s ? '<akomaNtoso><FRBRalias name="eli" value="x/' + kind + '"/></akomaNtoso>' : 'no session');
} else if (url.endsWith('@originale')) { writeFileSync(at('session'), 'originale'); process.stdout.write(page); }
else {
  const left = Number(read('fail') || 0);
  if (left) { writeFileSync(at('fail'), String(left - 1)); process.exit(28); }
  writeFileSync(at('session'), url.split('!vig=')[1]); process.stdout.write(page);
}
`;
const ACT = { urn: 'urn:nir:stato:legge:2020;1', gu: '2020-01-01', code: '20G00001' };

function site(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'fetcher-')), bin = join(dir, 'bin'), path = process.env.PATH;
  mkdirSync(bin); writeFileSync(join(bin, 'curl'), SITE); chmodSync(join(bin, 'curl'), 0o755);
  process.env.PATH = `${bin}${delimiter}${path}`; process.env.FAKE_SITE = dir;
  t.after(() => { process.env.PATH = path; delete process.env.FAKE_SITE; rmSync(dir, { recursive: true, force: true }); });
  const data = join(dir, 'data');
  return { n: new Normattiva({ dir: data, gapMs: 0 }), fail: (k: number) => writeFileSync(join(dir, 'fail'), String(k)),
    saved: () => existsSync(data) ? readdirSync(data, { recursive: true }).map(String).filter(f => f.endsWith('.xml')).map(f => readFileSync(join(data, f), 'utf8')) : [] };
}

test('a text asked after the act was looked up is the text of that day, not the act as first published', async t => {
  const { n } = site(t);
  await n.akn(ACT, '2021-01-01');
  await n.resolve(ACT.urn); // moves the session to the first text
  const x = await n.akn(ACT, '2022-01-01');
  assert.equal(isOriginal(x), false); assert.match(x, /CONSOLIDATED\/2022-01-01/);
});

test('a page that fails to open is tried again before the text is asked', async t => {
  const { n, fail } = site(t);
  await n.resolve(ACT.urn); fail(2);
  assert.match(await n.akn(ACT, '2022-01-01'), /CONSOLIDATED\/2022-01-01/);
});

test('when the page never opens, nothing is saved', async t => {
  const { n, fail, saved } = site(t);
  await n.resolve(ACT.urn); fail(99);
  await assert.rejects(n.akn(ACT, '2022-01-01'), /page did not open/);
  assert.deepEqual(saved(), []);
});

test('no request leaves for a text after the cutoff', async t => {
  const { n, saved } = site(t);
  assert.throws(() => n.akn(ACT, '2024-01-01'), CutoffError);
  assert.deepEqual(saved(), []);
});

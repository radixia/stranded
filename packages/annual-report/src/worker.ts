/** Browser worker: the whole engine, off the main thread. The report never leaves the machine. */
import { check, type Report, type Ctx } from './engine.ts';
import type { BaseLabels, BaseTaxonomy } from './base.ts';
import { factView, labeller, proof, statements, type LabelFn } from './view.ts';
import { openPackage } from './package.ts';
const VERSIONS = ['2025-03-27', '2024-03-27', '2022-03-24', '2021-03-24']; const base = new Map<string, BaseTaxonomy>(), labs = new Map<string, BaseLabels>(); let root = ''; let rep: Report | undefined, cur: Ctx | undefined, label: LabelFn;
const json = async (p: string) => { const r = await fetch(new URL(p, root)); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); };
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
self.onmessage = async (ev: MessageEvent) => { const m = ev.data; try {
  if (m.type === 'init') { root = m.root; return; }
  if (m.type === 'check') { const bytes = new Uint8Array(m.buffer as ArrayBuffer); post({ type: 'step', text: 'Opening the package' }); const pk = openPackage(m.name, bytes); const xs = [...pk.files].filter(([p]) => p.endsWith('.xsd')).map(([, b]) => new TextDecoder().decode(b)).join(''); const v = VERSIONS.find(x => xs.includes(`/${x}/`));
    if (v && !base.has(v)) { post({ type: 'step', text: `Loading the ${v.slice(0, 4)} ESEF taxonomy` }); base.set(v, await json(`data/${v}.json`)); }
    post({ type: 'step', text: 'Reading tags and running the rules' }); const t = Date.now(); rep = check(m.name, bytes, { versions: VERSIONS, load: x => base.get(x) }); const ms = Date.now() - t; cur = [...rep.results].sort((a, b) => b.ctx.inst.facts.length - a.ctx.inst.facts.length)[0]!.ctx;
    const lang = cur.lang?.toLowerCase().startsWith('it') ? 'it' : 'en'; const lk = `${v}-${lang}`; if (v && !labs.has(lk)) try { labs.set(lk, await json(`data/${v}-labels-${lang}.json`)); } catch { /* own labels only */ } label = labeller(cur, labs.get(lk)); const I = cur.inst;
    const main = rep.results.find(r => r.ctx === cur)!.findings; const other = rep.results.length - 1;
    post({ type: 'result', name: m.name, ms, version: v, lang: cur.lang, facts: I.facts.map(f => factView(cur!, f, label)), statements: statements(cur, label), findings: main.map(({ el, ...f }, i) => ({ ...f, i })), files: rep.pkg.files.size, other, entity: [...I.contexts.values()][0]?.entity.trim(), events: rep.log.events }); }
  if (m.type === 'proof' && cur) { const f = m.factIdx !== undefined ? cur.inst.facts[m.factIdx] : undefined; const el = f?.el ?? rep!.results.find(r => r.ctx === cur)!.findings[m.finding]?.el; const marks = new Set((m.marks as number[] ?? []).map(i => cur!.inst.facts[i]!.el)); if (el) marks.add(el); const visual = el && el.ns !== 'http://www.w3.org/2001/XMLSchema' && cur.docs.includes(el.doc); post({ type: 'proof', id: m.id, ...(el && visual ? proof(cur, el, marks) : { html: '', css: [] }), source: el ? el.source(700) : '' }); }
} catch (e) { post({ type: 'error', message: String((e as Error).message ?? e) }); } };

import { existsSync, readFileSync } from 'node:fs';
import type { BaseProvider } from '../src/engine.ts';
import type { BaseLabels, BaseRelations, BaseTaxonomy, Framework } from '../src/base.ts';
export const DATA = process.env.AR_DATA ?? '/home/user/ar-data';
const memo = new Map<string, unknown>(); const j = <T>(n: string): T | undefined => { if (!memo.has(n)) { const f = `${DATA}/base/${n}.json`; memo.set(n, existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : undefined); } return memo.get(n) as T | undefined; };
export const nodeBases: BaseProvider = { versions: ['2025-03-27', '2024-03-27', '2022-03-24', '2021-03-24'], load: v => j<BaseTaxonomy>(v) };
export const relations = (v: string, fw: Framework) => j<BaseRelations>(`${v}-${fw}-rel`);
export const labels = (v: string, fw: Framework, lang: string) => j<BaseLabels>(`${v}-${fw}-${lang}`);

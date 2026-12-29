/** Reads a trial balance written as CSV: Italian or English headers and numbers, one signed column or debit and credit. */
import type { DraftIssue, Ledger, LedgerRow } from './types.ts';

function records(text: string, sep: string): { cells: string[]; line: number }[] {
  const out: { cells: string[]; line: number }[] = []; let cells: string[] = [], cell = '', quoted = false, line = 1, start = 1;
  const end = () => { cells.push(cell); if (cells.some(c => c.trim())) out.push({ cells: cells.map(c => c.trim()), line: start }); cells = []; cell = ''; };
  for (let i = 0; i < text.length; i++) { const ch = text[i]!;
    if (ch === '\n') line++;
    if (quoted) { if (ch !== '"') cell += ch; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (ch === sep) { cells.push(cell); cell = ''; } else if (ch === '\n') { end(); start = line; } else if (ch !== '\r') cell += ch; }
  if (cell || cells.length) end(); return out;
}
/** Which character marks decimals, judged on the whole file. `sure` is false when every number could be read both ways. */
export function decimalMark(cells: string[]): { mark: ',' | '.'; sure: boolean } {
  let comma = 0, dot = 0, unclear = 0;
  for (const c of cells) { const s = c.replace(/[^\d.,]/g, ''), lc = s.lastIndexOf(','), ld = s.lastIndexOf('.'); if (lc < 0 && ld < 0) continue;
    if (lc >= 0 && ld >= 0) { if (lc > ld) comma++; else dot++; continue; }
    const m = lc >= 0 ? ',' : '.', parts = s.split(m), other = () => m === ',' ? dot++ : comma++, same = () => m === ',' ? comma++ : dot++;
    if (parts.length > 2) other(); else if (parts[1]!.length !== 3 || parts[0]!.length > 3 || parts[0] === '0' || !parts[0]) same(); else unclear++; }
  if (comma !== dot) return { mark: comma > dot ? ',' : '.', sure: !(comma && dot) };
  return { mark: ',', sure: !unclear && !comma };
}
export function parseAmount(s: string, mark: ',' | '.'): number | undefined {
  let t = s.replace(/[\s\u00a0\u202f'’€$£]/g, '').replace(/^(EUR|USD|GBP|CHF)|(EUR|USD|GBP|CHF)$/i, '').replace(/[−–]/g, '-'); if (!t || t === '-') return 0;
  let sign = 1; const side = /^(.*?)(DR|CR|D|A)$/i.exec(t); if (side) { t = side[1]!; if (/^(CR|A)$/i.test(side[2]!)) sign = -1; }
  if (/^\(.*\)$/.test(t)) { t = t.slice(1, -1); sign = -sign; } if (t.endsWith('-')) t = '-' + t.slice(0, -1);
  t = (mark === ',' ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '')); return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? sign * Number(t) : undefined;
}

type Col = 'code' | 'label' | 'segment' | `${'current' | 'prior' | 'opening'}${'' | 'Debit' | 'Credit'}`;
function columns(head: string[]): Map<Col, number> {
  const h = head.map(x => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()), m = new Map<Col, number>(), put = (c: Col, i: number) => { if (!m.has(c)) m.set(c, i); };
  const years = [...new Set(h.flatMap(x => /\b(20\d\d)\b/.exec(x)?.[1] ?? []))].sort().reverse();
  h.forEach((x, i) => {
    if (/segment|settore/.test(x)) return put('segment', i);
    if (/^(cod|codice|code|conto|account|n\.?|no\.?)\b/.test(x) && !/descr|name|label|nome/.test(x) && !m.has('code')) return put('code', i);
    if (/descr|label|denomin|name|nome|^conto|^account/.test(x)) return put('label', i);
    const y = /\b(20\d\d)\b/.exec(x)?.[1]; const when = /opening|apertura|inizial/.test(x) ? 'opening' : /prior|preced|previous|comparat/.test(x) ? 'prior' : y ? (['current', 'prior', 'opening'] as const)[years.indexOf(y)] : /current|corrente|saldo|balance|amount|importo|dare|avere|debit|credit/.test(x) ? 'current' : undefined;
    if (when) put(`${when}${/dare|debit/.test(x) ? 'Debit' : /avere|credit/.test(x) ? 'Credit' : ''}`, i);
  }); return m;
}

export function parseLedger(csv: string): Ledger {
  const issues: DraftIssue[] = [], text = csv.replace(/^\ufeff/, ''), first = text.slice(0, text.indexOf('\n') < 0 ? undefined : text.indexOf('\n'));
  const sep = [';', '\t', ',', '|'].map(s => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0], recs = records(text, sep), none = (code: string, message: string): Ledger => ({ rows: [], hasOpening: false, issues: [{ code, severity: 'error', message }] });
  if (recs.length < 2) return none('ledgerEmpty', 'The ledger has no rows. It needs a header row and one row per account.');
  const col = columns(recs[0]!.cells), has = (c: Col) => col.has(c), amount = (w: 'current' | 'prior' | 'opening') => has(w) || has(`${w}Debit`) || has(`${w}Credit`);
  const lacking = [!has('code') && 'account code', !has('label') && 'account name', !amount('current') && 'current amount', !amount('prior') && 'prior amount'].filter(Boolean);
  if (!has('code') || !has('label') || !amount('current')) return none('ledgerColumns', `The ledger header "${recs[0]!.cells.join(' | ')}" has no column for: ${lacking.join(', ')}.`);
  if (!amount('prior')) issues.push({ code: 'ledgerNoPrior', severity: 'warning', message: 'The ledger has no prior-year amounts. IAS 1.38 requires comparative figures; the draft shows none.' });
  const nums = [...col].filter(([c]) => /^(current|prior|opening)/.test(c)).map(([, i]) => i), { mark, sure } = decimalMark(recs.slice(1).flatMap(r => nums.map(i => r.cells[i] ?? '')));
  if (!sure) issues.push({ code: 'numberFormatUnclear', severity: 'warning', message: `The amounts can be read in two ways. They were read with "${mark}" as the decimal mark: check one amount.` });
  const rows: LedgerRow[] = []; const at = new Map<string, LedgerRow>();
  for (const { cells, line } of recs.slice(1)) {
    const one = (c: Col): number => { const i = col.get(c); if (i === undefined) return 0; const v = parseAmount(cells[i] ?? '', mark); if (v === undefined) { issues.push({ code: 'amountUnreadable', severity: 'error', message: `Line ${line}: "${cells[i]}" is not an amount. The account was read as zero in that column.`, accounts: [cells[col.get('code')!] ?? ''] }); return 0; } return v; };
    const read = (w: 'current' | 'prior' | 'opening') => has(w) ? one(w) : one(`${w}Debit`) - one(`${w}Credit`);
    const code = cells[col.get('code')!] ?? '', label = cells[col.get('label')!] ?? '';
    if (!code) { issues.push({ code: 'rowWithoutAccount', severity: 'warning', message: `Line ${line} ("${label}") has no account code, so it was read as a heading or total and left out.` }); continue; }
    const row: LedgerRow = { code, label, current: read('current'), prior: read('prior'), ...(amount('opening') ? { opening: read('opening') } : {}), ...(cells[col.get('segment') ?? -1] ? { segment: cells[col.get('segment')!] } : {}), line };
    const k = `${code}|${row.segment ?? ''}`; if (at.has(k)) issues.push({ code: 'accountTwice', severity: 'warning', message: `Account ${code} appears on lines ${at.get(k)!.line} and ${line}. Both amounts were counted.`, accounts: [code] }); at.set(k, row); rows.push(row);
  }
  return { rows, hasOpening: amount('opening'), issues };
}

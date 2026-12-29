/** Inline XBRL transformation registries 1 to 5, written from the published registry specifications (xbrl.org). Registries 4 and 5 are complete, in every language. */
type R = { value?: string; error?: string };
const T = 'http://www.xbrl.org/inlineXBRL/transformation/';
const REG: Record<string, number> = { [T + '2010-04-20']: 1, [T + '2011-07-31']: 2, [T + '2015-02-26']: 3, [T + '2019-04-19']: 4 /* candidate draft of 4 */, [T + '2020-02-12']: 4, [T + '2022-02-16']: 5 };
export const registryOf = (ns: string): number | undefined => REG[ns];
/** Published with status "Recommendation" (the 2019 text of registry 4 was only a candidate). */
export const isRecommendation = (ns: string) => ns in REG && !ns.endsWith('2019-04-19');

const D = '([0-9]{1,2})', Y = '([0-9]{1,2}|[0-9]{4})', S = '[^0-9]+', ST = '[^0-9]*[^0-9a-zA-Z]+';
const bad = (s: string, what: string): R => ({ error: `"${s.length > 40 ? s.slice(0, 40) + '…' : s}" is not ${what}` });
const p2 = (n: string | number) => String(n).padStart(2, '0'); const yr = (y: string) => y.length <= 2 ? '20' + p2(y) : y;
/** Devanagari and full-width digits to ASCII. */
const ascii = (s: string) => s.replace(/[०-९]/g, c => String(c.charCodeAt(0) - 0x966)).replace(/[０-９]/g, c => String(c.charCodeAt(0) - 0xff10));

/** Month spellings: 12 comma-separated groups of alternatives; each is accepted in lower case, UPPER CASE and Capitalised. */
const MONTHS: Record<string, string> = {
  bg: 'ян,фев,мар,апр,май|маи,юни,юли,авг,сеп,окт,ное,дек', da: 'jan,feb,mar,apr,maj,jun,jul,aug,sep,okt,nov,dec', de: 'jan|jän|jaen,feb,mär|maer|mar,apr,mai,jun,jul,aug,sep,okt,nov,dez',
  cs: 'ledna|led,února|unora|úno|uno,března|brezna|bře|bre,dubna|dub,května|kvetna|kvě|kve,června|cervna|čvn|cvn,července|cervence|čvc|cvc,srpna|srp,září|zari|zář|zar,října|rijna|říj|rij,listopadu|lis,prosince|pro',
  csMY: 'leden|ledna|lednu|led,únor|unor|února|unora|únoru|unoru|úno|uno,březen|brezen|března|brezna|březnu|breznu|bře|bre,duben|dubna|dubnu|dub,květen|kveten|května|kvetna|květnu|kvetnu|kvě|kve,červen|cerven|června|cervna|červnu|cervnu|čvn|cvn,červenec|cervenec|července|cervence|červenci|cervenci|čvc|cvc,srpen|srpna|srpnu|srp,září|zari|zář|zar,říjen|rijen|října|rijna|říjnu|rijnu|říj|rij,listopad|listopadu|lis,prosinec|prosince|prosinci|pro',
  cy: 'ion,chwe,maw,ebr,mai,meh,gor,aws,med,hyd,tach,rhag', cyMY: 'ion,chwe,maw|faw,ebr,mai|fai,meh|feh,gor|ngor,aws,med|fed,hyd,tach|dach|nhach|thach,rhag|rag',
  el: 'ιαν,φεβ,μαρ,απρ|αριλ,μαι,ιουν,ιουλ,αυγ,σεπ,οκτ,νοε,δεκ', es: 'ene,feb,mar,abr,may,jun,jul,ago,sep,oct,nov,dic', et: 'jaan,veebr,märts|marts,apr,mai,juuni,juuli,aug,sept,okt,nov,dets', fi: 'tam,hel,maa,huh,tou,kes,hei,elo,syy,lok,mar,jou',
  fr: 'janv,févr|fevr,mars,avr,mai,juin,juil,août|aout,sept,oct,nov,déc|dec', hr: 'sij,velj,ožu|ozu,tra,svi,lip,srp,kol,ruj,lis,stu,pro', hu: 'jan,feb,márc|marc,ápr|apr,máj|maj,jún|jun,júl|jul,aug,szept,okt,nov,dec', it: 'gen,feb,mar,apr,mag,giu,lug,ago,set,ott,nov,dic',
  lt: 'sau,vas,kov,bal,geg,bir,lie,rugp|rgp,rugs|rgs,spa|spl,lap,gru|grd', lv: 'janv,febr,marts,apr,maijs,jūn|jun,jūl|jul,aug,sept,okt,nov,dec', nl: 'jan,feb,maa|mrt,apr,mei,jun,jul,aug,sep,okt,nov,dec', no: 'jan,feb,mar,apr,mai,jun,jul,aug,sep,okt,nov,des',
  pl: 'sty,lut,mar,kwi,maj,cze,lip,sie,wrz,paź|paz,lis,gru', pt: 'jan,fev,mar,abr,mai,jun,jul,ago,set,out,nov,dez', ro: 'ian,feb,mar,apr,mai,iun,iul,aug,sep,oct,noi|nov,dec', sk: 'jan,feb,mar,apr,máj|maj,jún|jun,júl|jul,aug,sep,okt,nov,dec', sl: 'jan,feb,mar,apr,maj,jun,jul,avg,sep,okt,nov,dec', sv: 'jan,feb,mar,apr,maj,jun,jul,aug,sep,okt,nov,dec',
  en: 'january|jan,february|feb,march|mar,april|apr,may,june|jun,july|jul,august|aug,september|sep,october|oct,november|nov,december|dec', hi: 'जनवरी,फरवरी,मार्च,अप्रैल,मई,जून,जुलाई,अगस्त,सितंबर,अक्टूबर,नवंबर,दिसंबर',
};
/** What may follow the month at the end of a day-month date: longest ending of the full month name. */
const TAIL: Record<string, string> = { cs: '\\.?', en: '', es: '[^0-9]{0,7}', cy: '[^0-9]{0,7}', et: '[^0-9]{0,5}', fr: '[^0-9]{0,5}', fi: '[^0-9]{0,8}', el: '[^0-9]{0,8}', pl: '[^0-9]{0,9}', ro: '[^0-9]{0,7}' };
/** Languages where the month is not to be found inside a word that follows the day. */
const STRICT = new Set(['cy', 'fi', 'pl']);
/** Which orders each language has. */
const DMY = ['bg', 'cs', 'cy', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'it', 'nl', 'no', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv'];
const lexicon = new Map<string, { alt: string; at: Map<string, number> }>();
function words(key: string) {
  let l = lexicon.get(key); if (l) return l; const at = new Map<string, number>();
  MONTHS[key]!.split(',').forEach((g, i) => { for (const w of g.split('|')) for (const v of key === 'en' ? [w.toUpperCase(), w[0]!.toUpperCase() + w.slice(1)] : [w, w.toUpperCase(), w[0]!.toUpperCase() + w.slice(1)]) at.set(v, i + 1); });
  l = { alt: '(' + [...at.keys()].sort((a, b) => b.length - a.length).join('|') + ')', at }; lexicon.set(key, l); return l;
}
/** Greek is published with accents, without, and with Latin look-alike capitals: all reduce to the same plain letters. */
const plainGreek = (s: string) => s.replace(/[IAO]/g, c => ({ I: 'Ι', A: 'Α', O: 'Ο' })[c]!).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const date = (y: string, m: number, d: number, s: string): R => { const Yr = yr(y), n = new Date(Date.UTC(2000, m - 1, d)); n.setUTCFullYear(+Yr, m - 1, d); return m >= 1 && m <= 12 && n.getUTCMonth() === m - 1 && n.getUTCDate() === d ? { value: `${Yr}-${p2(m)}-${p2(d)}` } : bad(s, 'a date that exists'); };
const yearMonth = (y: string, m: number, s: string): R => m >= 1 && m <= 12 ? { value: `${yr(y)}-${p2(m)}` } : bad(s, 'a month and year that exist');
const monthDay = (m: number, d: number, s: string): R => { const r = date('2000', m, d, s); return r.value ? { value: `--${r.value.slice(5)}` } : r; };

/** Compiled matcher of one date rule: groups in the order of `parts`. */
type DateRule = { re: RegExp; parts: ('d' | 'm' | 'y')[]; at?: Map<string, number>; pre?: (s: string) => string };
const cache = new Map<string, DateRule | null>();
function dateRule(name: string): DateRule | null {
  const hit = cache.get(name); if (hit !== undefined) return hit; const r = build(name); cache.set(name, r); return r;
}
function build(n: string): DateRule | null {
  const re = (x: string) => new RegExp(`^(?:${x})$`, 'u');
  switch (n) {
    case 'date-day-month': return { re: re(D + S + D), parts: ['d', 'm'] };
    case 'date-month-day': return { re: re(D + S + D), parts: ['m', 'd'] };
    case 'date-day-month-year': return { re: re(D + S + D + S + Y), parts: ['d', 'm', 'y'], pre: ascii };
    case 'date-month-day-year': return { re: re(D + S + D + S + Y), parts: ['m', 'd', 'y'] };
    case 'date-month-year': return { re: re(D + S + Y), parts: ['m', 'y'], pre: ascii };
    case 'date-year-month': return { re: re(Y + S + D + '[^0-9]*'), parts: ['y', 'm'], pre: ascii };
    case 'date-year-month-day': return { re: re(Y + S + D + S + D + '[^0-9]*'), parts: ['y', 'm', 'd'], pre: ascii };
  }
  const ROMAN = '(I{1,3}|IV|VI{0,3}|IX|XI{0,2}|i{1,3}|iv|vi{0,3}|ix|xi{0,2})', rom = new Map(['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'].flatMap((r, i) => [[r, i + 1], [r.toLowerCase(), i + 1]] as [string, number][]));
  if (n === 'date-day-monthroman') return { re: re(D + '[^0-9]*[^XVIxvi]' + ROMAN), parts: ['d', 'm'], at: rom };
  if (n === 'date-day-monthroman-year') return { re: re(D + '[^0-9]*[^XVIxvi]' + ROMAN + '[^XVIxvi][^0-9]*' + Y), parts: ['d', 'm', 'y'], at: rom };
  if (n === 'date-monthroman-year') return { re: re(ROMAN + '[^XVIxvi][^0-9]*' + Y), parts: ['m', 'y'], at: rom };
  const q = /^date-(.*monthname.*)-([a-z]{2})$/.exec(n); if (!q || !(q[2]! in MONTHS)) return null; const [, order, l] = q as unknown as [string, string, string]; const w = words(l);
  const pre = l === 'el' ? plainGreek : l === 'hi' ? ascii : undefined, at = w.at, M = w.alt, sep = STRICT.has(l) ? ST : S, tail = TAIL[l] ?? '[^0-9]{0,6}', after = l === 'bg' || l === 'pl' ? '[^0-9]*' : '';
  const mk = (x: string, parts: DateRule['parts'], a = at): DateRule => ({ re: re(x), parts, at: a, pre }); const wide = '[^0-9]*';
  if (DMY.includes(l)) {
    if (order === 'day-monthname' && l !== 'hi') return mk(D + sep + M + tail, ['d', 'm']);
    if (order === 'day-monthname-year') return mk(D + sep + M + (l === 'cs' ? '[^0-9a-zA-Z]+[^0-9]*' : S) + (l === 'hi' ? '([0-9]{2}|[0-9]{4})' : Y) + after, ['d', 'm', 'y']);
    if (order === 'monthname-year') { const my = l === 'cs' || l === 'cy' ? words(l + 'MY') : w; return mk(my.alt + (l === 'cs' ? '[^0-9a-zA-Z]+[^0-9]*' : S) + (l === 'hi' ? '([0-9]{2}|[0-9]{4})' : Y) + after, ['m', 'y'], my.at); }
  }
  if (l === 'en') { if (order === 'monthname-day') return mk(M + S + D + '[a-zA-Z]{0,2}', ['m', 'd']); if (order === 'monthname-day-year') return mk(M + S + D + S + Y, ['m', 'd', 'y']); if (order === 'year-monthname') return mk(Y + S + M, ['y', 'm']); }
  if (l === 'hu') { if (order === 'monthname-day') return mk(M + S + D, ['m', 'd']); if (order === 'year-monthname-day') return mk(Y + S + M + S + D, ['y', 'm', 'd']); if (order === 'year-monthname') return mk(Y + S + M + '[^0-9]{0,7}', ['y', 'm']); }
  if (l === 'lt') { if (order === 'monthname-day') return mk(M + S + D + wide, ['m', 'd']); if (order === 'year-monthname-day') return mk(Y + ST + M + S + D + wide, ['y', 'm', 'd']); if (order === 'year-monthname') return mk(Y + ST + M + wide, ['y', 'm']); }
  if (l === 'lv') { if (order === 'day-monthname') return mk(D + S + M + '[^0-9]{0,6}', ['d', 'm']); if (order === 'year-day-monthname') return mk(Y + S + D + S + M + wide, ['y', 'd', 'm']); if (order === 'year-monthname') return mk(Y + S + M + '[^0-9]{0,7}', ['y', 'm']); }
  return null;
}
function runDate(r: DateRule, s: string): R {
  const m = r.re.exec(r.pre ? r.pre(s) : s); if (!m) return bad(s, 'a date in the order its format expects'); const v: Record<string, string> = {}; r.parts.forEach((p, i) => { v[p] = m[i + 1]!; });
  const mo = r.at?.get(v.m!) ?? +v.m!; return v.d === undefined ? yearMonth(v.y!, mo, s) : v.y === undefined ? monthDay(mo, +v.d, s) : date(v.y, mo, +v.d, s);
}

/** First year of each Japanese era, less one. */
const ERA: Record<string, number> = { 明: 1867, 大: 1911, 昭: 1925, 平: 1988, 令: 2018 };
function japanese(s: string, day: boolean): R {
  const m = /^(明治|明|大正|大|昭和|昭|平成|平|令和|令)[\s\u00a0]*([0-9]{1,2}|元)[\s\u00a0]*年[\s\u00a0]*([0-9]{1,2})[\s\u00a0]*月(?:[\s\u00a0]*([0-9]{1,2})[\s\u00a0]*日)?$/.exec(ascii(s)); if (!m || (m[4] !== undefined) !== day) return bad(s, 'a Japanese era date');
  const y = String(ERA[m[1]![0]!]! + (m[2] === '元' ? 1 : +m[2]!)); return day ? date(y, +m[3]!, +m[4]!, s) : yearMonth(y, +m[3]!, s);
}
/** Months of the Indian national calendar, in the order the registry tests them. */
const SAKA: [RegExp, number][] = [[/C\S*ait|चैत्र/, 1], [/Vai|वैशाख|बैसाख/, 2], [/Jy|ज्येष्ठ/, 3], [/dha|ḍha|आषाढ/, 4], [/vana|Śrāvaṇa|श्रावण|सावन/, 5], [/Bh\S+dra|Proṣṭhapada|भाद्रपद|भादो/, 6], [/in|आश्विन/, 7], [/K\S+rti|कार्तिक/, 8], [/M\S+rga|Agra|मार्गशीर्ष|अगहन/, 9], [/Pau|पौष/, 10], [/M\S+gh|माघ/, 11], [/Ph\S+lg|फाल्गुन/, 12]];
function indian(s: string): R {
  const m = /^([0-9]{1,2})([^0-9]+)([0-9]{4}|[0-9]{2})$/.exec(ascii(s)); if (!m) return bad(s, 'a date of the Indian national calendar'); const mo = SAKA.find(([re]) => re.test(m[2]!))?.[1]; if (!mo) return bad(s, 'a date of the Indian national calendar');
  // Two-digit years fall in 2000-2099, that is Saka 1922-2021.
  const y = m[3]!.length === 4 ? +m[3]! : +m[3]! + (+m[3]! < 22 ? 2000 : 1900), g = y + 78, leap = (g % 4 === 0 && g % 100 !== 0) || g % 400 === 0; const len = (k: number) => k === 1 ? (leap ? 31 : 30) : k <= 6 ? 31 : 30, d = +m[1]!; if (d < 1 || d > len(mo)) return bad(s, 'a date that exists');
  let off = d - 1; for (let k = 1; k < mo; k++) off += len(k); return { value: new Date(Date.UTC(g, 2, leap ? 21 : 22) + off * 864e5).toISOString().slice(0, 10) };
}

/** Canonical decimal: no leading zeros, a digit before the point. */
const plain = (int: string, frac?: string) => (int.replace(/^0+(?=\d)/, '') || '0') + (frac ? '.' + frac : '');
function number(s: string, group: string, point: '.' | ','): R {
  const m = new RegExp(`^([${group} \\u00a00-9]*)(?:\\${point}([ \\u00a00-9]+))?$`).exec(s); const i = m?.[1]!.replace(/[^0-9]/g, '') ?? '', f = m?.[2]?.replace(/[^0-9]/g, '');
  return m && (i || f) && f !== '' ? { value: plain(i, f) } : bad(s, `a number written with "${point}" for decimals`);
}
function units(s: string, group: string): R { const m = new RegExp(`^([0-9${group}]+)[^0-9${group}][^0-9]*([0-9]{1,2})[^0-9]*$`).exec(ascii(s)); const i = m?.[1]!.replace(/[^0-9]/g, ''); return m && i ? { value: plain(i, p2(m[2]!)) } : bad(s, 'an amount with units, such as "3 euro 50 cent"'); }
const APOS = "'`´’′", COMMA = '.,，';

/** Rules of registries 4 and 5, by their published names. */
function current(n: string, s: string, reg: number): R | undefined {
  switch (n) {
    case 'fixed-zero': return { value: '0' }; case 'fixed-empty': return { value: '' }; case 'fixed-true': return { value: 'true' }; case 'fixed-false': return { value: 'false' };
    case 'num-dot-decimal': return number(s, ',', '.'); case 'num-comma-decimal': return number(s, '.', ','); case 'num-unit-decimal': return units(s, COMMA);
    case 'date-jpn-era-year-month': return japanese(s, false); case 'date-jpn-era-year-month-day': return japanese(s, true); case 'date-ind-day-monthname-year-hi': case 'date-ind-day-month-year-hi': return indian(s);
  }
  if (reg >= 5) { if (n === 'num-dot-decimal-apos') return number(s, ',' + APOS, '.'); if (n === 'num-comma-decimal-apos') return number(s, '.' + APOS, ','); if (n === 'num-unit-decimal-apos') return units(s, COMMA + APOS + '＇'); }
  else if (n.endsWith('-cy')) return undefined;
  const r = dateRule(n); return r ? runDate(r, s) : undefined;
}
const DASH = /^[-\u058a\u05be\u2010-\u2015\ufe58\ufe63\uff0d]$/;
/** Older registries: same functions under other names, with tighter digit grouping. */
const OLD: Record<string, string> = { datedaymonth: 'date-day-month', datedaymonthdk: 'date-day-monthname-da', datedaymonthen: 'date-day-monthname-en', datedaymonthyear: 'date-day-month-year', datedaymonthyeardk: 'date-day-monthname-year-da', datedaymonthyearen: 'date-day-monthname-year-en', datemonthday: 'date-month-day', datemonthdayen: 'date-monthname-day-en', datemonthdayyear: 'date-month-day-year', datemonthdayyearen: 'date-monthname-day-year-en', datemonthyear: 'date-month-year', datemonthyeardk: 'date-monthname-year-da', datemonthyearen: 'date-monthname-year-en', datemonthyearin: 'date-monthname-year-hi', dateyearmonthday: 'date-year-month-day', dateyearmonthdaycjk: 'date-year-month-day', dateyearmonthcjk: 'date-year-month', dateyearmonthen: 'date-year-monthname-en', dateerayearmonthjp: 'date-jpn-era-year-month', dateerayearmonthdayjp: 'date-jpn-era-year-month-day', calindaymonthyear: 'date-ind-day-monthname-year-hi',
  // Registry 1
  dateslashus: 'date-month-day-year', datedotus: 'date-month-day-year', dateslasheu: 'date-day-month-year', datedoteu: 'date-day-month-year', datelongus: 'date-monthname-day-year-en', dateshortus: 'date-monthname-day-year-en', datelonguk: 'date-day-monthname-year-en', dateshortuk: 'date-day-monthname-year-en' };
function old(n: string, s: string): R | undefined {
  switch (n) {
    case 'zerodash': case 'numdash': return DASH.test(s) ? { value: '0' } : bad(s, 'a dash'); case 'nocontent': return s === '' ? { value: '' } : bad(s, 'empty'); case 'booleantrue': return { value: 'true' }; case 'booleanfalse': return { value: 'false' };
    case 'numdotdecimal': case 'numcommadot': case 'numspacedot': case 'numdotdecimalin': return /^[0-9]{1,3}([, \u00a0]?[0-9]{3})*(\.[0-9]+)?$/.test(s) || n === 'numdotdecimalin' && /^[0-9][0-9, \u00a0]*(\.[0-9]+)?$/.test(s) ? number(s, ',', '.') : bad(s, 'a number written with "." for decimals');
    case 'numcommadecimal': case 'numdotcomma': case 'numspacecomma': case 'numcomma': return /^[0-9]{1,3}([. \u00a0]?[0-9]{3})*(,[0-9]+)?$/.test(s) ? number(s, '.', ',') : bad(s, 'a number written with "," for decimals');
    case 'numunitdecimal': case 'numunitdecimalin': return units(s, COMMA + (n.endsWith('in') ? ' \u00a0' : ''));
    case 'datedaymonthyearin': { const r = current('date-day-monthname-year-hi', s, 5)!; return r.value ? r : current('date-day-month-year', s, 5); }
  }
  return OLD[n] ? current(OLD[n]!, s, 5) : undefined;
}
/** Applies rule `name` of the registry with namespace `ns` to displayed text. */
export function transform(ns: string, name: string, s: string): R {
  const reg = REG[ns]; if (!reg) return { error: `Unknown transformation registry ${ns}` }; const t = s.replace(/[ \t\r\n]+/g, ' ').replace(/^ | $/g, '');
  return (reg >= 4 ? current(name, t, reg) : old(name, t)) ?? { error: `Format "${name}" does not exist in transformation registry ${reg}` };
}

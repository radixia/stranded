import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Access to Normattiva with the hold-out rule enforced in one place.
 *
 * Builders may only see law up to CUTOFF. Any request for a later text is
 * refused, and rows dated after it are removed from change lists before they
 * are cached. The sealed evaluator runs with a later cutoff and its own data
 * directory. Every request is logged.
 */
export const BUILD_CUTOFF = '2023-12-31';
const BASE = 'https://www.normattiva.it';
const UA = 'Mozilla/5.0 (compatible; law-engine-research)';

export class CutoffError extends Error {}
export class MissingError extends Error {}
/** Raised offline when a text has not been downloaded yet. */
export class NotCachedError extends Error {}

export interface ActKey { urn: string; gu: string; code: string } // gu = ISO publication date

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** The longest acts (budget laws) take 15 seconds or more to begin answering: a short limit loses exactly the acts that matter most. */
export function curl(args: string[]): Promise<{ ok: boolean; body: string; err: string }> {
  return new Promise(resolve =>
    execFile('curl', ['-sS', '-L', '--connect-timeout', '8', '-m', '120', '--speed-time', '45', '--speed-limit', '100', '--compressed', '-A', UA, ...args], { maxBuffer: 1 << 29 }, (e, body, err) =>
      resolve({ ok: !e, body, err: String(err || e || '') })));
}

/** The file says it is the act as first published, not a consolidated text. */
export const isOriginal = (xml: string) => /<FRBRalias[^>]*\/ORIGINAL\b/.test(xml.slice(0, 8000));

export class Normattiva {
  readonly dir: string;
  readonly cutoff: string;
  private jar: string;
  private last = 0;
  readonly gapMs: number;
  readonly offline: boolean;

  constructor(opts: { dir: string; cutoff?: string; gapMs?: number; worker?: string; offline?: boolean }) {
    this.dir = opts.dir;
    this.cutoff = opts.cutoff ?? BUILD_CUTOFF;
    this.gapMs = opts.gapMs ?? 400;
    this.offline = opts.offline ?? false;
    mkdirSync(this.dir, { recursive: true });
    this.jar = join(this.dir, `cookies-${opts.worker ?? process.pid}`);
  }

  private guard(date: string, what: string) {
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error(`bad date ${date}`);
    if (date > this.cutoff) throw new CutoffError(`${what} ${date} is after the cutoff ${this.cutoff}`);
  }

  private async get(url: string, valid: (b: string) => boolean, prepare?: () => Promise<void>): Promise<string> {
    let why = '';
    for (let i = 0; i < 6; i++) {
      const wait = this.last + this.gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      const r = await curl(['-b', this.jar, '-c', this.jar, url]);
      this.last = Date.now();
      const good = r.ok && valid(r.body);
      appendFileSync(join(this.dir, 'requests.log'),
        `${new Date().toISOString()}\t${good ? 'ok' : 'retry'}\t${r.body.length}\t${url}\n`);
      if (good) return r.body;
      if (r.ok && i > 0 && /Normattiva - Errore/.test(r.body)) throw new MissingError(url);
      why = r.err || r.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200);
      await sleep(300 * 2 ** i);
      await prepare?.();
    }
    throw new Error(`failed: ${url}: ${why}`);
  }

  /** Normattiva answers for an act only after its page was opened in the same session. */
  private opened = '';
  private async open(act: ActKey, date: string, force = false) {
    const id = `${act.gu}${act.code}`;
    if (this.opened === id && !force) return;
    this.opened = '';
    let answered = false;
    for (let i = 0; i < 4 && !this.opened; i++) {
      const r = await curl(['-b', this.jar, '-c', this.jar, `${BASE}/uri-res/N2Ls?${act.urn}!vig=${date}`]);
      this.last = Date.now();
      // Only a page that did open moves the session. After a failure it stays on another page, and the site would answer for that one.
      if (r.ok && r.body.includes('codiceRedaz')) this.opened = id; else await sleep(300 * 2 ** i);
      answered ||= r.ok && /Normattiva - Errore/.test(r.body);
    }
    // An error page is an answer: there may be no text for that day. Silence is not.
    if (!this.opened && !answered) throw new Error(`page did not open: ${act.urn}@${date}`);
  }

  private async cached(name: string, make: () => Promise<string>): Promise<string> {
    const h = createHash('sha1').update(name).digest('hex').slice(0, 2);
    const f = join(this.dir, h, name);
    if (existsSync(f)) return readFileSync(f, 'utf8');
    if (this.offline) throw new NotCachedError(name);
    const body = await make();
    mkdirSync(join(this.dir, h), { recursive: true });
    writeFileSync(f, body);
    return body;
  }

  /** Akoma Ntoso text of an act as in force on `date`. */
  akn(act: ActKey, date: string): Promise<string> {
    this.guard(act.gu, 'act published'); this.guard(date, 'text in force');
    const d = (s: string) => s.replaceAll('-', '');
    return this.cached(`${act.gu}_${act.code}@${date}.xml`, async () => {
      await this.open(act, date);
      const ask = () => this.get(`${BASE}/do/atto/caricaAKN?dataGU=${d(act.gu)}&codiceRedaz=${act.code}&dataVigenza=${d(date)}`,
        b => b.includes('<akomaNtoso') && b.includes('</akomaNtoso>'), () => this.open(act, date, true));
      try {
        const first = await ask();
        if (date <= act.gu || !isOriginal(first)) return first;
        // The site can answer with the act as first published whatever the date. Believe it only when it says so again after opening the page anew.
        await this.open(act, date, true);
        if (!this.opened) throw new Error(`page did not open: ${act.urn}@${date}`);
        return await ask();
      }
      catch (e) { if (e instanceof MissingError) return 'missing'; throw e; }
    }).then(b => { if (b === 'missing') throw new MissingError(`${act.urn}@${date}`); return b; });
  }

  /** An act as first in force: some are not served on their publication day. */
  async original(act: ActKey): Promise<string> {
    for (const n of [0, 1, 15, 16, 31, 61, 121, 181]) {
      const d = new Date(Date.parse(`${act.gu}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
      if (d > this.cutoff) break;
      try { return await this.akn(act, d); } catch (e) { if (!(e instanceof MissingError)) throw e; }
    }
    throw new MissingError(act.urn);
  }

  /** Resolve a URN to its Gazzetta key. The page is read for the key only and is not kept. */
  async resolve(urn: string): Promise<ActKey> {
    const s = await this.cached(`${urn.replace(/[^\w.;:-]/g, '_')}.key`, async () => {
      let b: string;
      try { b = await this.get(`${BASE}/uri-res/N2Ls?${urn}@originale`, x => x.includes('codiceRedaz')); }
      catch (e) { if (e instanceof MissingError) return 'missing missing'; throw e; }
      // This page moved the session to the act as first published: the next text must open its own page.
      this.opened = '';
      const m = /dataPubblicazioneGazzetta=(\d{4}-\d\d-\d\d)[^"]*?codiceRedazionale=(\w+)/.exec(b);
      if (!m) throw new Error(`no key for ${urn}`);
      return `${m[1]} ${m[2]}`;
    });
    const [gu, code] = s.split(' ') as [string, string];
    if (gu === 'missing') throw new MissingError(urn);
    return { urn, gu, code };
  }
}

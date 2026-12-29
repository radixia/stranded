/** Removes every trace of tagging, by editing the source text, so that what is left is the page a reader sees and nothing else. */
import { parseXml, type XDoc, type XEl } from '../xml.ts';

const IX = /^http:\/\/www\.xbrl\.org\/\d{4}\/inlineXBRL$/;
const HINT = /ifrs|esef|xbrl|\bfact|continuation|contextref|unitref|-sec-ix|\bix[-_:]/i;
const XMLNS = /\s+xmlns:[\w.-]+\s*=\s*("[^"]*"|'[^']*')/g;

function startEnd(s: string, pos: number): number { let q = ''; for (let i = pos; i < s.length; i++) { const c = s[i]!; if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') return i + 1; } return s.length; }

/** Fresh documents without ix elements, ix:header, taxonomy namespaces, links to taxonomies, tagging ids or class names. */
export function strip(docs: XDoc[]): XDoc[] {
  const ids = new Map<string, string>(); const id = (v: string) => { let r = ids.get(v); if (!r) ids.set(v, r = `n${ids.size + 1}`); return r; };
  return docs.map(doc => {
    const s = doc.source; const cuts: [number, number, string][] = [];
    const st: XEl[] = [doc.root];
    while (st.length) {
      const e = st.pop()!;
      if (IX.test(e.ns)) {
        if (e.local === 'header' || e.local === 'hidden') { cuts.push([e.pos, e.end || startEnd(s, e.pos), '']); continue; }
        const a = startEnd(s, e.pos); cuts.push([e.pos, a, '']); if (e.end > a) { const b = s.lastIndexOf('</', e.end - 1); if (b >= a) cuts.push([b, e.end, '']); }
      } else {
        let edit = e.parent === null;
        for (const a of e.attrs) { if (a.local === 'id' || a.local === 'name' && e.local === 'a' || a.local.startsWith('data-') || a.prefix && a.ns !== 'http://www.w3.org/XML/1998/namespace') edit = true; else if (a.value.length < 4096 && (a.local === 'class' || a.local === 'style' || a.local === 'title') && HINT.test(a.value)) edit = true; else if (a.local === 'href' && a.value[0] === '#') edit = true; }
        if (edit) { const a = startEnd(s, e.pos); cuts.push([e.pos, a, retag(s.slice(e.pos, a), e.parent === null)]); }
      }
      for (let i = e.children.length - 1; i >= 0; i--) { const c = e.children[i]!; if (typeof c !== 'string') st.push(c); }
    }
    function retag(t: string, root: boolean): string {
      if (root) t = t.replace(XMLNS, m => /xlink|svg/i.test(m) ? m : '');
      return t.replace(/\s+([\w:.-]+)\s*=\s*("[^"]*"|'[^']*')/g, (m, n: string, q: string) => {
        const v = q.slice(1, -1), low = n.toLowerCase();
        if (low === 'id' || low === 'name' && /^<a\s/.test(t)) return ` ${n}="${id(v)}"`;
        if (low === 'href' && v[0] === '#') return ` ${n}="#${id(v.slice(1))}"`;
        if (low.startsWith('data-')) return '';
        if (n.includes(':') && !/^(xml|xlink|xmlns):/.test(n)) return '';
        if (low === 'class' && HINT.test(v)) { const c = v.split(/\s+/).filter(x => !HINT.test(x)); return c.length ? ` ${n}="${c.join(' ')}"` : ''; }
        if (low === 'style' && /-sec-ix/i.test(v)) return ` ${n}=${q[0]}${v.split(';').filter(x => !/-sec-ix/i.test(x)).join(';')}${q[0]}`;
        if (low === 'title' && HINT.test(v)) return '';
        return m;
      });
    }
    cuts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out: string[] = []; let at = 0;
    for (const [a, b, r] of cuts) { if (a < at) continue; out.push(s.slice(at, a), r); at = b; }
    out.push(s.slice(at));
    return parseXml(out.join('').replace(/<!--(?!\[if)[\s\S]*?-->/g, m => HINT.test(m) ? '' : m), doc.uri);
  });
}

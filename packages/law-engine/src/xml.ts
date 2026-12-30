export interface El { name: string; attrs: Record<string, string>; kids: (El | string)[] }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decode = (s: string) => s.replace(/&(#x?[\da-fA-F]+|\w+);/g, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);

/** Minimal reader for the well-formed XML that Normattiva exports. */
export function parseXml(src: string): El {
  const root: El = { name: '#root', attrs: {}, kids: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!(?:[^>])*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (let m; (m = re.exec(src));) {
    const top = stack[stack.length - 1]!;
    // The site escapes "&" again and again: one address went from 2 to 7 times "amp;" and back with no amendment.
    if (m[6] !== undefined) top.kids.push(decode(m[6].replace(/&(?:amp;)+/g, '&amp;')));
    else if (m[1] !== undefined) top.kids.push(m[1]);
    else if (m[2] !== undefined) {
      if (top.name !== m[2]) throw new Error(`unbalanced </${m[2]}> inside <${top.name}>`);
      stack.pop();
    } else if (m[3] !== undefined) {
      const el: El = { name: m[3], attrs: {}, kids: [] };
      for (const a of m[4]!.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) el.attrs[a[1]!] = decode(a[2] ?? a[3] ?? '');
      top.kids.push(el);
      if (!m[5]) stack.push(el);
    }
  }
  if (stack.length !== 1) throw new Error(`unclosed <${stack[stack.length - 1]!.name}>`);
  return root;
}

export const isEl = (k: El | string): k is El => typeof k !== 'string';
export const kids = (e: El, name?: string) => e.kids.filter(isEl).filter(k => !name || k.name === name);
export const kid = (e: El, name: string) => kids(e, name)[0];
export function find(e: El, name: string): El | undefined {
  for (const k of e.kids) if (typeof k !== 'string') { if (k.name === name) return k; const f = find(k, name); if (f) return f; }
  return undefined;
}
export function all(e: El, name: string, out: El[] = []): El[] {
  for (const k of e.kids) if (typeof k !== 'string') { if (k.name === name) out.push(k); all(k, name, out); }
  return out;
}
export const text = (e: El): string => e.kids.map(k => typeof k === 'string' ? k : text(k)).join('');

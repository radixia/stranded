import { PKG, pkgPath } from '../package.ts';
import type { Evidence } from '../findings.ts';
import type { Fact } from '../ixbrl.ts';
import type { XEl } from '../xml.ts';
/** Same as engine.ts's fileOf; kept apart so that a rule file can be loaded without loading the engine. */
export const fileOf = (uri: string) => uri.startsWith(PKG) ? pkgPath(uri) : uri;
export const factEvidence = (f: Fact, label?: string): Evidence => ({ factIdx: f.idx, file: fileOf(f.el.doc.uri), line: f.el.line(), elementId: f.id, shown: f.shown.trim().slice(0, 80), ...(label ? { label } : {}), value: f.value.slice(0, 80) });
export const elementEvidence = (e: XEl): Evidence => ({ file: fileOf(e.doc.uri), line: e.line(), elementId: e.attr('id'), shown: e.source() });

export const NS = {
  xhtml: 'http://www.w3.org/1999/xhtml', ix: 'http://www.xbrl.org/2013/inlineXBRL', xbrli: 'http://www.xbrl.org/2003/instance', link: 'http://www.xbrl.org/2003/linkbase',
  xlink: 'http://www.w3.org/1999/xlink', xbrldi: 'http://xbrl.org/2006/xbrldi', xbrldt: 'http://xbrl.org/2005/xbrldt', xsd: 'http://www.w3.org/2001/XMLSchema', xsi: 'http://www.w3.org/2001/XMLSchema-instance',
  xml: 'http://www.w3.org/XML/1998/namespace', iso4217: 'http://www.xbrl.org/2003/iso4217', gen: 'http://xbrl.org/2008/generic', cat: 'urn:oasis:names:tc:entity:xmlns:xml:catalog', tp: 'http://xbrl.org/2016/taxonomy-package',
} as const;
export const AR = {
  parentChild: 'http://www.xbrl.org/2003/arcrole/parent-child', summation: 'http://www.xbrl.org/2003/arcrole/summation-item', summation11: 'https://xbrl.org/2023/arcrole/summation-item',
  conceptLabel: 'http://www.xbrl.org/2003/arcrole/concept-label', conceptRef: 'http://www.xbrl.org/2003/arcrole/concept-reference', elementLabel: 'http://xbrl.org/arcrole/2008/element-label', elementRef: 'http://xbrl.org/arcrole/2008/element-reference',
  all: 'http://xbrl.org/int/dim/arcrole/all', notAll: 'http://xbrl.org/int/dim/arcrole/notAll', hypercubeDimension: 'http://xbrl.org/int/dim/arcrole/hypercube-dimension', dimensionDomain: 'http://xbrl.org/int/dim/arcrole/dimension-domain', domainMember: 'http://xbrl.org/int/dim/arcrole/domain-member', dimensionDefault: 'http://xbrl.org/int/dim/arcrole/dimension-default',
  widerNarrower: 'http://www.esma.europa.eu/xbrl/esef/arcrole/wider-narrower', footnote: 'http://www.xbrl.org/2003/arcrole/fact-footnote',
} as const;
export const LR = { std: 'http://www.xbrl.org/2003/role/label', doc: 'http://www.xbrl.org/2003/role/documentation', terse: 'http://www.xbrl.org/2003/role/terseLabel', guidance: 'http://www.xbrl.org/2003/role/commentaryGuidance' } as const;
/** Concept key. */
export const K = (ns: string, local: string) => `${ns}#${local}`;
export const kNs = (k: string) => k.slice(0, k.lastIndexOf('#'));
export const kLocal = (k: string) => k.slice(k.lastIndexOf('#') + 1);

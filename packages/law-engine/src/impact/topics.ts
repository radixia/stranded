/**
 * Rules that a clause depends on without citing them.
 *
 * REVIEW STATUS: written by an engineer from the law as it stood on
 * 31 December 2023, and not yet checked by a lawyer. Every link made from this
 * table is marked "dedotta" and carries its reason.
 *
 * To add a topic: give it signal words (matched on text without accents, in
 * lower case), the articles that govern it, and, when a rule holds only in some
 * settings, a `when` that the whole document must meet. Name the comma whenever
 * the topic rests on one part of an article: it is what keeps alerts few.
 */
import type { Clause, ClientDocument, LegalBasis, LegalPath } from './domain.ts';

export interface Governs { act: string; article: string; path?: LegalPath; when?: RegExp; /** The clause must also say this. */ if?: RegExp;
  /** The article covers many subjects: a change counts only if it speaks of what the clause speaks of. */ broad?: true; until?: string }
export interface Topic {
  id: string; name: string;
  /** Any one of these signals the topic. */
  words: RegExp[];
  /** If present, the clause must also match this. */
  also?: RegExp;
  /** A clause matching this is about something else. */
  not?: RegExp;
  /** Words that show a change is about this topic. Default: `words`. */
  about?: RegExp;
  governs: Governs[];
}
const lgs = (d: string) => `urn:nir:stato:decreto.legislativo:${d}`, law = (d: string) => `urn:nir:stato:legge:${d}`;
const D231 = lgs('2001-06-08;231'), TUS = lgs('2008-04-09;81'), D81 = lgs('2015-06-15;81'), PRIV = lgs('2003-06-30;196');
const CONS = lgs('2005-09-06;206'), STAT = law('1970-05-20;300'), CC = 'urn:nir:stato:regio.decreto:1942-03-16;262';
const PAY = lgs('2002-10-09;231'), WB = lgs('2023-03-10;24'), TU165 = lgs('2001-03-30;165'), INFO = lgs('1997-05-26;152');
const TRASP = lgs('2022-06-27;104'), AML = lgs('2007-11-21;231'), SMART = law('2017-05-22;81'), MAT = lgs('2001-03-26;151');
const c = (num: string, letter?: string): LegalPath => [{ kind: 'comma', num }, ...(letter ? [{ kind: 'letter' as const, num: letter }] : [])];
const arts = (act: string, ...ids: string[]): Governs[] => ids.map(article => ({ act, article }));
const broad = (act: string, ...ids: string[]): Governs[] => arts(act, ...ids).map(g => ({ ...g, broad: true }));
const PUBLIC = /dipendent[ei] pubblic|controllo pubblico|ente pubblico|responsabile della prevenzione della corruzione|\brpct\b|societa in house/;

export const TOPICS_AS_OF = '2023-12-31';
export const TOPICS: Topic[] = [
  { id: 'whistleblowing', name: 'segnalazione di illeciti (whistleblowing)',
    words: [/whistle ?-?blow/, /segnalant/, /segnalazion[ei] (?:di|delle|relative a|circostanziat[ae]|interne?|anonim[ae])[^.]{0,40}?(?:illecit|violazion|condott|irregolarit|internal?|anonim)/, /canal[ei] (?:\w+ ){0,3}(?:di|per le|per la) segnalazion/, /canali? (?:intern[oi] )?di segnalazione/],
    about: /segnal|whistle|ritorsi|riservatezza dell'identita/,
    governs: [{ act: D231, article: '6', path: c('2-bis') }, { act: D231, article: '6', path: c('2-ter'), until: '2023-07-14' }, { act: D231, article: '6', path: c('2-quater'), until: '2023-07-14' },
      { act: TU165, article: '54-bis', when: PUBLIC, until: '2023-07-14' }, { act: law('2017-11-30;179'), article: '3', if: /segret|riservat/, until: '2023-07-14' },
      ...arts(WB, '4', '5', '6', '12', '17'), { act: law('1966-07-15;604'), article: '4', if: /licenzia/ }, { act: PRIV, article: '2-undecies', path: c('1', 'f'), if: /identita|diritti|accesso/ }] },
  { id: 'modello-231-requisiti', name: 'requisiti del modello organizzativo e organismo di vigilanza',
    words: [/organismo di vigilanza/, /\bodv\b/, /adozione (?:ed? (?:efficace )?attuazione )?del modello/], also: /compit|poter|nomin|flussi|verific|vigil|esim|aggiorna|autonom/,
    not: /segnalant|whistle/, about: /organismo|vigilanza|modell/,
    governs: [{ act: D231, article: '6', path: c('1') }, { act: D231, article: '6', path: c('2') }, { act: D231, article: '7' }] },
  { id: 'sanzioni-231', name: 'sanzioni interdittive e misure cautelari a carico dell\'ente', words: [/sanzion[ei] interdittiv/, /interdizione dall'esercizio/, /commissario giudiziale/, /misur[ae] cautelar[ei] (?:interdittiv|a carico)/],
    about: /interdittiv|commissario|sequestro/, governs: arts(D231, '9', '13', '15', '17', '45') },
  { id: 'termini-pagamento', name: 'termini di pagamento e interessi di mora nelle transazioni commerciali',
    words: [/pagament[oi][^.]{0,120}?(?:entro|a) (?:\w+ ?\(?)?\d+ ?\)?(?: \([^)]*\))? giorni/, /(?:entro|a) (?:\w+ ?\(?)?\d+ ?\)?(?: \([^)]*\))? giorni[^.]{0,60}?(?:fattura|pagament)/, /interessi (?:moratori|di mora)/, /ritardat[oi] pagament/],
    not: /retribuzion|canone di locazione|consumator/, about: /pagament|interess|mora/, governs: arts(PAY, '2', '3', '4', '5', '6', '7') },
  { id: 'contratto-a-termine', name: 'contratto di lavoro a tempo determinato', words: [/(?:contratt[oi]|assunzion[ei]|assunt[oi]|rapport[oi])[^.]{0,60}?(?:a termine|a tempo determinato)/, /causal[ei][^.]{0,60}?(?:termine|determinato)/],
    about: /termine|durata|determinat|proroga|rinnov/, governs: arts(D81, '19', '20', '21', '23', '24') },
  { id: 'periodo-di-prova', name: 'periodo di prova', words: [/(?:periodo|patto) di prova/], about: /prova/, governs: [{ act: CC, article: '2096' }, { act: TRASP, article: '7' }] },
  { id: 'informativa-lavoratore', name: 'informazioni al lavoratore sulle condizioni del rapporto',
    words: [/informa(?:zion|tiv)[aei][^.]{0,80}?(?:condizioni|rapporto) (?:di|del rapporto di) lavoro/, /lettera di assunzione/, /(?:orario|programmazione)[^.]{0,60}?(?:prevedibil|di lavoro (?:e|sono) )/],
    about: /informa|orario|lavoratore/, governs: arts(INFO, '1', '4') },
  { id: 'sistemi-automatizzati', name: 'sistemi decisionali o di monitoraggio automatizzati sul lavoro',
    words: [/sistem[ai] (?:decisional[ei]|di monitoraggio|algoritmic[oi])[^.]{0,60}?automatizzat/, /algoritm[^.]{0,80}?(?:lavorator|dipendent|turn|candidat|personale)/, /(?:lavorator|dipendent|turn|candidat|personale)[^.]{0,80}?algoritm/],
    about: /automatizzat|monitoraggio/, governs: arts(INFO, '1-bis') },
  { id: 'controlli-a-distanza', name: 'controllo a distanza dei lavoratori', words: [/videosorveglianza/, /controll[oi] a distanza/, /geolocalizzazion/, /strumenti (?:informatici )?(?:di lavoro|aziendali)[^.]{0,100}?(?:controll|monitor|log)/], about: /controll|strument|impiant/, governs: arts(STAT, '4') },
  { id: 'procedimento-disciplinare', name: 'procedimento disciplinare', words: [/(?:sanzion[ei]|provvediment[oi]|procediment[oi]|contestazion[ei]) disciplinar/], about: /disciplinar|contestazion/, governs: [...arts(STAT, '7'), { act: CC, article: '2106' }] },
  { id: 'mansioni', name: 'mutamento di mansioni e trasferimento', words: [/mansion[ei][^.]{0,60}?(?:divers|superior|inferior|equivalent|modific|assegna)/, /trasferiment[oi] (?:del lavoratore|del dipendente|ad altra (?:sede|unita))/], governs: [{ act: CC, article: '2103' }] },
  { id: 'licenziamento', name: 'licenziamento e preavviso', words: [/licenziament/, /giusta causa[^.]{0,80}?(?:lavorator|dipendent|rapporto di lavoro)/, /preavviso[^.]{0,60}?(?:ccnl|lavorator|dimission)/], not: /clausola risolutiva/,
    governs: [...arts(law('1966-07-15;604'), '1', '2', '3', '4', '5', '6', '7'), { act: CC, article: '2118' }, { act: CC, article: '2119' }] },
  { id: 'part-time', name: 'lavoro a tempo parziale', words: [/(?:tempo parziale|part[- ]time)/], about: /parziale/, governs: arts(D81, '4', '5', '6', '7', '8') },
  { id: 'somministrazione', name: 'somministrazione di lavoro', words: [/somministrazione di (?:lavoro|manodopera|personale)/, /agenzia per il lavoro/], about: /somministra/, governs: arts(D81, '30', '31', '32', '33', '34', '35') },
  { id: 'lavoro-agile', name: 'lavoro agile', words: [/lavoro agile/, /smart ?-?working/], about: /agile|priorita|disabil|figli/, governs: arts(SMART, '18', '19', '20', '21', '22', '23') },
  { id: 'congedi-genitori', name: 'congedi dei genitori', words: [/congedo (?:di )?(?:maternita|paternita|parentale|obbligatorio)/, /congedi (?:parental|per i genitori)/], about: /congedo|matern|patern|parental/, governs: arts(MAT, '16', '27-bis', '28', '32', '34', '36') },
  { id: 'permessi-disabilita', name: 'permessi per l\'assistenza a persone con disabilità', words: [/permess[oi][^.]{0,80}?(?:disabil|handicap|assisten[^.]{0,20}familiar|legge 104)/], about: /permess|assisten|disabil|handicap/, governs: arts(law('1992-02-05;104'), '33') },
  { id: 'patto-non-concorrenza', name: 'patto di non concorrenza', words: [/non concorrenza/, /patto di (?:non )?concorrenza/], governs: [{ act: CC, article: '2125' }, { act: CC, article: '1751-bis' }, { act: CC, article: '2596' }] },
  { id: 'clausole-vessatorie', name: 'approvazione specifica delle clausole onerose', words: [/approva(?:no|zione)? specific(?:a|amente)/, /specific(?:a|amente) approva/, /clausole vessatorie/], governs: [{ act: CC, article: '1341' }, { act: CC, article: '1342' }] },
  { id: 'penale', name: 'clausola penale', words: [/\ba titolo di penale/, /\bpenal[ei] (?:pari|di importo|giornalier|per (?:il|ogni) |contrattual)/, /clausola penale/], governs: [{ act: CC, article: '1382' }, { act: CC, article: '1384' }] },
  { id: 'risoluzione', name: 'risoluzione per inadempimento', words: [/clausola risolutiva espressa/, /diffida ad adempiere/, /risoluzione di diritto/], governs: [{ act: CC, article: '1454' }, { act: CC, article: '1456' }] },
  { id: 'forza-maggiore', name: 'impossibilità ed eccessiva onerosità sopravvenuta', words: [/forza maggiore/, /eccessiva onerosita/], governs: [{ act: CC, article: '1256' }, { act: CC, article: '1463' }, { act: CC, article: '1467' }] },
  { id: 'abuso-dipendenza', name: 'abuso di dipendenza economica', words: [/dipendenza economica/], governs: arts(law('1998-06-18;192'), '9') },
  { id: 'recesso-consumatore', name: 'diritto di recesso del consumatore', words: [/(?:diritto di )?recesso[^.]{0,120}?(?:14|quattordici|consumator)/, /consumator[^.]{0,120}?recesso/], about: /recesso/, governs: arts(CONS, '52', '53', '54', '55', '56', '57', '58', '59') },
  { id: 'informazioni-precontrattuali', name: 'informazioni al consumatore prima del contratto a distanza', words: [/(?:prima|precontrattual)[^.]{0,120}?consumator[^.]{0,120}?(?:inform|caratteristich|prezzo)/, /informazioni precontrattual/], about: /informa|contratt/, governs: arts(CONS, '48', '49', '51') },
  { id: 'annuncio-riduzione-prezzo', name: 'annunci di riduzione di prezzo', words: [/(?:sconti?|riduzion[ei] di prezzo|promozion[ei]|sald[oi])[^.]{0,140}?(?:prezz|percentual|precedent|consumator)/, /prezzo (?:barrato|precedente|di partenza)/], about: /prezzo|riduzion/, governs: arts(CONS, '17-bis') },
  { id: 'pratiche-commerciali', name: 'pratiche commerciali scorrette', words: [/pratic(?:a|he) commercial[ei]/, /recension[ei]/, /(?:messaggi|comunicazion[ei]|claim) (?:pubblicitar|promozional|commercial)[^.]{0,100}?(?:ingannevol|veritier|consumator|corrett)/], about: /pratic|consumator|recension|ingannevol|omission/, governs: [...arts(CONS, '20'), ...broad(CONS, '21', '22', '23', '24', '27')] },
  { id: 'garanzia-legale', name: 'garanzia legale di conformità', words: [/garanzia legale/, /(?:difett[oi]|garanzia|mancanza) di conformita/], about: /conformita|garanzia|difett/, governs: arts(CONS, '128', '129', '130', '133', '135-bis') },
  { id: 'clausole-abusive', name: 'clausole abusive nei contratti del consumatore', words: [/foro (?:del|di residenza del) consumatore/, /consumator[^.]{0,80}?(?:foro|residenza o domicilio)/], governs: arts(CONS, '33', '34', '36', '66-bis') },
  { id: 'sicurezza-appalti', name: 'sicurezza nei lavori affidati a terzi', words: [/duvri/, /rischi (?:da|di) interferenz/, /idoneita tecnico[- ]professionale/], about: /interferen|appalt|impres|idoneita/, governs: arts(TUS, '26') },
  { id: 'responsabilita-solidale', name: 'responsabilità solidale negli appalti', words: [/solidal[ei][^.]{0,120}?(?:retribu|contribut|appalt)/, /(?:retribu|contribut)[^.]{0,120}?solidal/, /\bdurc\b/], governs: [{ act: lgs('2003-09-10;276'), article: '29' }, { act: CC, article: '1676' }] },
  { id: 'obblighi-datore-sicurezza', name: 'obblighi del datore di lavoro, del dirigente e del preposto', words: [/(?:datore di lavoro|dirigent[ei])[^.]{0,120}?(?:dispositivi di protezione|dpi|medico competente|prevenzione)/, /\bpreposti?\b/], about: /dirigent|prepost|medico competente|protezione individuale|\bdpi\b|vigila/, governs: broad(TUS, '18', '19') },
  { id: 'valutazione-rischi', name: 'valutazione dei rischi', words: [/valutazione dei rischi/, /\bdvr\b/], about: /rischi/, governs: arts(TUS, '17', '28', '29') },
  { id: 'formazione-sicurezza', name: 'formazione sulla sicurezza', words: [/formazion[^.]{0,120}?(?:sicurezza|accordo stato[- ]regioni|preposti|antincendio)/, /(?:sicurezza|preposti)[^.]{0,120}?formazion/], about: /formazion|addestrament/, governs: arts(TUS, '37') },
  { id: 'sorveglianza-sanitaria', name: 'sorveglianza sanitaria', words: [/sorveglianza sanitaria/, /medico competente/, /visit[ae] medic[ah]/], about: /medico|sanitari|visita/, governs: [{ act: TUS, article: '25' }, { act: TUS, article: '41' }, { act: TUS, article: '18', path: c('1', 'a') }] },
  { id: 'attrezzature', name: 'uso delle attrezzature di lavoro', words: [/attrezzature (?:di lavoro|a noleggio|messe a disposizione)/, /carrell[oi] elevator/, /(?:noleggio|concessione in uso)[^.]{0,80}?(?:attrezzatur|macchin|operatore)/], about: /attrezzatur|noleggi/, governs: arts(TUS, '71', '72', '73') },
  { id: 'privacy-limiti-diritti', name: 'limiti ai diritti dell\'interessato', words: [/diritti dell'interessato[^.]{0,160}?(?:limit|differ|esclus|pregiudizio)/, /(?:limit|differ|esclus)[^.]{0,120}?diritti dell'interessato/], about: /diritti|riservatezza|pregiudizio/, governs: arts(PRIV, '2-undecies') },
  { id: 'adeguata-verifica', name: 'adeguata verifica della clientela', words: [/adeguata verifica/, /titolar[ei] effettiv/], about: /verifica|titolare effettivo|client/, governs: arts(AML, '17', '18', '19', '20', '21', '22') },
  { id: 'operazioni-sospette', name: 'segnalazione di operazioni sospette', words: [/operazion[ei] sospett/], about: /sospett/, governs: arts(AML, '35', '36', '39') },
  { id: 'segreti-commerciali', name: 'segreti commerciali', words: [/segret[oi] (?:commercial|industrial|aziendal)/, /know[- ]how/], governs: arts(lgs('2005-02-10;30'), '98', '99') },
  { id: 'locazione-commerciale', name: 'locazione di immobili a uso non abitativo', words: [/locazion[^.]{0,120}?uso (?:diverso|commercial|non abitativ|uffici)/, /indennita (?:per la perdita|di) (?:dell')?avviamento/], about: /locazion|conduttor|avviament/, governs: arts(law('1978-07-27;392'), '27', '28', '32', '34', '38') },
  { id: 'tracciabilita', name: 'tracciabilità dei flussi finanziari', words: [/tracciabilita dei flussi/, /conto corrente dedicato/, /\bcig\b/], about: /tracciabil|flussi|cont[oi] corrent/, governs: arts(law('2010-08-13;136'), '3') },
];

/** Lower case, no accents, and "attivita'" written as "attivita": statutes and contracts spell it differently. */
export const fold = (s: string) => s.replace(/[’‘`´]/g, "'").normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/([aeiou])'(?=[\s,;.:)]|$)/g, '$1').replace(/\s+/g, ' ');

/** Do clause and change speak of the same thing? "Medico competente" and "dirigente" belong to one topic but are not the same rule. */
export function sharesSubject(topic: Topic, clause: string, change: string): boolean {
  if (!topic.about) return true;
  const all = (s: string) => new Set([...s.matchAll(new RegExp(topic.about!.source, 'g'))].map(m => m[0].slice(0, 6)));
  const mine = all(clause), theirs = all(change);
  return mine.size ? [...mine].some(w => theirs.has(w)) : theirs.size > 0;
}

export const topicOf = (id: string | undefined) => TOPICS.find(t => t.id === id);

/**
 * Rules this clause seems to depend on, each with the words that suggested it.
 * `context` is the title of the document and of the sections above the clause:
 * under "Tutela del segnalante", "gli atti ritorsivi sono nulli" needs no more.
 */
export function inferBasis(clause: Clause, doc: ClientDocument, context: string[] = []): LegalBasis[] {
  const t = fold(clause.text), whole = fold(doc.text), above = context.map(fold), out: LegalBasis[] = [];
  // A title has no rule in it: its clauses speak for it.
  if (clause.heading && t.length <= fold(clause.heading).length + clause.number.length + 12) return out;
  for (const topic of TOPICS) {
    if (topic.not?.test(t)) continue;
    let hit: string | undefined, from = '';
    if (!topic.also || topic.also.test(t)) for (const w of topic.words) { hit = w.exec(t)?.[0]; if (hit) break; }
    if (!hit && topic.about) {
      const i = above.findIndex(a => topic.words.some(w => w.test(a)));
      if (i >= 0) { hit = topic.about.exec(t)?.[0]; from = ` sotto il titolo «${context[i]}»`; }
    }
    if (!hit) continue;
    for (const g of topic.governs) {
      if (g.when && !g.when.test(whole) || g.if && !g.if.test(t)) continue;
      out.push({ clauseId: clause.id, act: g.act, annex: g.act === CC ? 'CODICE CIVILE' : '', article: g.article, path: g.path ?? [], source: 'dedotta',
        quote: hit, topic: topic.id, ...(g.broad ? { broad: true as const } : {}), reason: `la clausola tratta di ${topic.name} («${hit}»${from}) senza citare la norma`, doubts: ['collegamento dedotto dal tema, non da una citazione'] });
    }
  }
  return out;
}

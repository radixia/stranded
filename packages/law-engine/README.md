# Italian law engine

Reads an Italian act, applies the edits it orders to the laws it amends, and compares the result with the official text on Normattiva. Its output is never an official text.

This package is not part of Stranded and must not be merged to `main`. It is to move to its own private repository.

## Rules for anyone building it

1. **Nothing after 31 December 2023.** Do not look up, search for or recall any text of law, or any act, in force or published later. `src/fetcher.ts` refuses such requests: do not raise its cutoff or go around it (no curl, no web search for legal text). The final check depends on this.
2. **The validation year is 2020.** Never read its texts, diffs or failures: run `tools/score.ts` on it with `SHOW=0`, which prints totals only.
3. **Never silently wrong.** When the engine cannot be sure, it must say so in `doubts`. An edit that is wrong with no doubt is the worst result. A doubt on a correct edit costs a person's time, so doubts must be specific, not general.
4. **General rules only.** Never test for a particular act, article or number to make a score rise. A rule must be true of how Italian law is drafted or how Normattiva prints it.
5. **"Exact" stays strict.** `src/compare.ts` may set aside only what is not law. Do not loosen it to gain score; propose changes instead, with evidence.
6. The engine reads plain text only. Normattiva's own markup of an amending act (`<mod>`, `<ref>`, the editors' list) may be used to score, never to edit, because it does not exist on publication day.
7. No legal text, client document or downloaded file goes into Git. Test cases use short invented examples.

## Layout

| File | What it does |
| --- | --- |
| `src/fetcher.ts` | Normattiva access: cutoff, cache, log |
| `src/akn.ts`, `xml.ts`, `structure.ts` | Official XML or plain lines to an article tree (`model.ts`) |
| `src/cite.ts`, `quotes.ts`, `places.ts`, `directives.ts` | Amending text to a list of edits: acts named, quotations, where each instruction acts, what it orders. `node tools/reading.ts --show miss 2023` lists what is not read |
| `src/conversion.ts` | Laws converting a decree-law: annex to edits on the decree, converted text, which edits to other laws changed |
| `src/lost.ts` | Puts back passages that Normattiva's XML export leaves out; marks articles still incomplete |
| `src/editor.ts` | Tells an editor's comma or space from a wrong edit (counted apart, still wrong) |
| `src/apply.ts` | Edits to a new article, with doubts |
| `src/dates.ts` | When an act, or one edit, takes effect |
| `src/compare.ts`, `score.ts` | Exact comparison and totals |
| `src/impact/` | Which clauses of client documents a change touches, and the alert (see below) |

## Working on it

```bash
npm ci && npm run typecheck && npm test
```

```bash
SHOW=20 node tools/score.ts 2023 2022 2021
```

```bash
TEXT=1 node tools/explain.ts 'urn:nir:stato:decreto.legge:2023-01-05;2' 231 15
```

Scoring and explaining run offline on what `tools/fetch-corpus.ts` has cached in `.data/build`. Units not yet downloaded are left out of the totals.

## From a change of law to a client's clause

`src/impact/` is pure functions and an append-only list of events. `domain.ts` defines the words.

| File | What it does |
| --- | --- |
| `clauses.ts` | Splits a plain-text document into clauses with ids that survive edits elsewhere |
| `client-cite.ts` | Reads citations as lawyers write them, and the names a document defines ("il Decreto") |
| `topics.ts` | Reviewable table of topics, signal words and governing articles, for rules a clause does not cite |
| `basis.ts` | Joins the two: what each clause rests on |
| `changes.ts` | Turns an act into changes, article by article, showing which comma or letter really differs |
| `assess.ts` | Decides if a change matters for a clause, with a weight, or sets it aside with a rule and a reason |
| `alerts.ts` | Writes one alert in Italian for each document and amending act |
| `approval.ts` | Events and decisions. `sendable()` returns only alerts a named person approved, word for word. Nothing sends |
| `run.ts` | The whole path |

```bash
TEXT=1 node tools/impact.ts --out .data/impact.json 'urn:nir:stato:decreto.legislativo:2023-03-10;24'
```

- `topics.ts` was written by an engineer and **no lawyer has checked it**. It describes the law up to 31 December 2023.
- The documents in `fixtures/clients/` are invented by the author of the rules. Results on them are a demonstration, never a score. The goals (95% of touched clauses found, 80% of alerts useful) can only be measured by lawyers on real documents.
- An alert is only as good as the edits the engine reads: an instruction it misses raises nothing. Instructions it cannot tie to an article are listed in `acts[].unplaced`.
- Rules that a new act lays down on its own, without amending another act, are counted in the alert but not compared with the documents.

## How edits are counted

Each "(con l'art. ...)" of an editors' note is one edit, counted once:

| Note | Where it counts |
| --- | --- |
| Ordinary change | The act that has it, on the day the change applies |
| Decree-law, "convertito con modificazioni" | The conversion law, on the day after its publication |
| Conversion law, "la conversione" | Not counted: it repeats the note above. Counted once if the decree-law's list lacks it |
| Conversion law, "di conversione ... la modifica" | The conversion law, as an edit to the decree-law's own text |
| Repeal of a whole act | One edit, exact only if every article is |
| "che «...»", with no change ordered | Not counted; the number is in `left` |

`left` gives the number of notes not counted, by reason. `unproven` is a right result that was already in the official text the day before: it stays in the total and is not `exact`. `editorOnly` and `missed` are parts of the wrong ones, not extra. `unseen` are edits not read about which the engine raised no doubt. Edits that only the engine reads are counted once (`unlisted`).
Decree-laws never converted are checked on the day they lapse (`lapse`), without weight, since no list orders that change.

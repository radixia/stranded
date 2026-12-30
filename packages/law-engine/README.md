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
| `src/cite.ts`, `quotes.ts`, `directives.ts` | Amending text to a list of edits |
| `src/lost.ts` | Puts back units that Normattiva's export leaves out of the text |
| `src/apply.ts` | Edits to a new article, with doubts |
| `src/checks.ts` | Second opinions on each edit: they never change text, only add doubts |
| `src/dates.ts` | When an act, or one edit, takes effect |
| `src/compare.ts`, `score.ts` | Exact comparison and totals |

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

`DATA=<folder>` points both tools at another cache, for example a frozen copy to compare two versions of the code.

## Defects of Normattiva's export that the reader repairs

Each was checked against later versions of the same law, not assumed. The repairs apply equally to the text before an edit and to the official text it is scored against.

- **Lost full stop.** After text marked as new, `((...))`, the export drops the closing stop. In the next version it was there in 87 of 87 commas.
- **Forgotten units.** A new letter or comma may stand only in the file's list of insertions. It is put back when its label fits one place only (about 40 confirmed by a later version, none refuted). When several places fit, every edit to that article carries a doubt.
- **Glued labels.** "10.1.", "a-ter)" or a whole run of commas may sit inside the line of the unit before. They become units of their own; the words do not change.
- **Quoted units.** Commas quoted inside an amending law are its words, not its own commas.
- **Suppressed words** are printed as `(( . . . ))` until the next version, then vanish.

Scoring and explaining run offline on what `tools/fetch-corpus.ts` has cached in `.data/build`. Units not yet downloaded are left out of the totals.

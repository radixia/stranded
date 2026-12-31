# Italian law engine

Reads an Italian act, applies the edits it orders to the laws it amends, and compares the result with the official text on Normattiva. Its output is never an official text.

This package is not part of Stranded and must not be merged to `main`. It is to move to its own private repository.

## Rules for anyone building it

1. **Nothing after 31 December 2023.** Do not look up, search for or recall any text of law, or any act, in force or published later. `src/fetcher.ts` refuses such requests: do not raise its cutoff or go around it (no curl, no web search for legal text). The final check depends on this.
2. **The validation year is 2020.** Never read its texts, diffs or failures: run `tools/score.ts` on it with `SHOW=0`, which prints totals only. Recorded looks at the totals: 31 December 2026 (commit 917f510): 52.3% exact, 20.6% wrong or missed without a flag, 95% interval of the first 46 to 59% (resampling whole acts). An early counting script by one builder may have passed over cached 2020 texts: it gave counts and one snippet, and no rule came from it.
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
| `src/merge.ts` | Two changes to one text, kept both, word by word. Where they meet, a doubt |
| `src/editor.ts` | Tells an editor's comma or space from a wrong edit (counted apart, still wrong) |
| `src/lost.ts` | Puts back units that Normattiva's export leaves out of the text |
| `src/coverage.ts` | A second look at what the reader left unread, with its own simpler rules: each finding is a doubt that sends a person to an act and article, never an edit. Also follows an edit to an amending act on to the act that one amended |
| `src/apply.ts` | Edits to a new article, with doubts |
| `src/annex.ts`, `annex-read.ts`, `annex-rules.ts` | Annexes, tables and codes kept as attachments: names, instructions, edits |
| `src/checks.ts` | Second opinions on each edit: they never change text, only add doubts |
| `src/dates.ts`, `refs.ts` | When an act, or one edit, takes effect, and the words it rests on |
| `src/same-day.ts` | Several acts on one article and one day, applied in the order of publication |
| `src/later.ts` | Dates moved by acts published later |
| `src/shown.ts` | The result as Normattiva shows it: punctuation of new units and headings |
| `src/compare.ts`, `score.ts` | Exact comparison and totals |
| `src/impact/` | Which clauses of client documents a change touches, and the alert (see below) |
| `src/gazzetta.ts` | Gazzetta Ufficiale access: an issue's acts and their original text, in the same model |
| `src/intake.ts` | A day's issue to a summary of edits, targets, start dates and doubts. The annex of a conversion law is read into edits to its decree-law; what the decree-law then does to other laws is left to a person, with a doubt |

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

## The official text as shown, and the engine's own

The engine keeps two texts of its result:

- **Its own text**, which clients read: every unit has its full stop, every heading its brackets.
- **The text "as Normattiva shows it"** (`src/shown.ts`), derived from the first. Normattiva copies what the act quotes, mark by mark, and sets it right only in its next version of the article. `exact` compares this text with the official one, and the official one is not repaired.

The rules use only what is known on publication day: the act, the text of the day before, and which units the act made new. None changes a word. They were written on the acts of 2023 and then checked, unchanged, on 2022 and 2021. Counts are places that follow the rule against places that do not:

| Rule | 2023 | 2022 | 2021 |
| --- | --- | --- | --- |
| A new or replaced comma or article quoted without a closing stop is shown without it (the engine's own text adds it) | 576 / 43 | 662 / 51 | 751 / 50 |
| Quoted with a closing stop, it is shown with it | 469 / 4 | 466 / 4 | 475 / 5 |
| Except a new paragraph with no number, as in the codes: Normattiva writes the stop itself | 9 / 0 | 8 / 1 | 13 / 0 |
| A new article's heading quoted as "(Titolo)." is shown with that stop, one quoted without is shown without | 417 / 17 | 857 / 2 | 566 / 9 |
| When the article's next version comes, a heading marked as new, in the place kept for headings, loses its stop with the marks | 94 / 10 | 118 / 18 | 126 / 11 |
| A marked heading that stands in the text itself, as in the codes, keeps its stop | 12 / 2 | 34 / 0 | 22 / 0 |
| An unmarked heading that nobody rewrites keeps what it had: its stop, or its missing first bracket | 21 / 0 | 55 / 2 | 58 / 0 |

- Text marked as new gets its missing stop back at the next version, so the engine starts from its clean reading of the day before.
- When a conversion law corrects a unit that its decree-law had already written, the unit counts as quoted anew only if its end changed.
- Of the 17 headings that fail in 2023, 15 come from one act, the conversion of a decree-law, whose headings Normattiva typed without stop. Nothing in the act tells it apart.
- Letters and numbers quoted without mark have no rule of their own. Those that the export forgets are shown without any mark, the others with one about as often, and nothing in the act says which is which. The first rule is applied to them.

What the evidence does not settle stays wrong, with no doubt raised, because a doubt would not send anyone to a real problem. `silentMarks` counts those units.

### What the site's own page says

`tools/web-check.ts` compares the export with the site's page at the same date, for places that the reader repairs. One repair is a true export fault and is applied to the official text too: units that the export leaves out. All the others are the site's own habits.

| What the reader repairs | Page agrees with the repair | Page agrees with the export | Not found on the page |
| --- | --- | --- | --- |
| Unit missing from the export, put back | 144 | 5 | 10 |
| "." added at the end of new text | 0 | 130 | 16 |
| "." or ";" added after a unit put back | 0 | 60 | 3 |
| ")." after a heading, stop removed | 0 | 50 | 0 |
| First bracket of a heading put back | 0 | 3 | 0 |
| ";" added at the end of new text | 0 | 1 | 0 |

149 articles, 2021 to 2023, checked on 30 December 2026. "Not found" is mostly budget laws, whose page holds only the first part of a very long article. The 5 units that the page lacks too are in two articles: the editors list an insertion that the page does not show, for a reason not known. One of them (one edit of 2023) counts as exact because of the repair. Runs of `&amp;amp;` could not be checked this way: the pages that have them are cut before that point.

`score.ts` also gives `level`, the score after levelling both texts, as a secondary figure.

## What the reader levels in a text before editing it

Each was checked against later versions of the same law, not assumed. They give the engine a clean text to edit, and are the reading behind `level`. Except for forgotten units, they do not touch the official text behind `exact`.

- **Lost full stop.** After text marked as new, `((...))`, Normattiva shows no closing stop when the act quotes none. In the next version it was there in 87 of 87 commas.
- **Headings.** "(Titolo)." of an article marked as new is printed "(Titolo)" once the mark goes: 122 of 135 times, in 57 laws; 6 times the stop stayed. In 5 the opening bracket went with the mark, and it is put back. A heading that lost both brackets is left as a difference.
- **`&` escaped over and over.** In 7 laws `&` is printed as `&amp;amp;...`, with a count that rises and falls (2 to 7) while nothing amends the text. It is read as `&`.
- **Forgotten units.** A new letter or comma may stand only in the file's list of insertions. It is put back when its label fits one place only (about 40 confirmed by a later version, none refuted). When several places fit, every edit to that article carries a doubt.
- **Glued labels.** "10.1.", "a-ter)" or a whole run of commas may sit inside the line of the unit before. They become units of their own; the words do not change. Commas that follow a list are often left inside its last letter: one is cut off only when its number is the next one, opens no other line, follows a full stop that closes no abbreviation, and stands outside quotation marks (1,109 more units in 467 acts).
- **Misprinted labels.** "((2)). Testo", "2 Testo", "7.((COMMA", "861. gli" and "1-bis.1 Testo" open a comma when the number is the next one after a full stop. A comma keeps the label as printed. Three numbers in a row also reopen a list whose earlier commas the export lost ("2-ter." then "7.", "8.", "9.").
- **Unnumbered commas.** Older acts do not number them. The export opens each with a line break followed by a space; a break without the space is only a line.
- **Points under a letter.** "i), ii)" after a letter that ends with a colon belong to that letter, and "aaa)" follows "zz)".
- **Quoted units.** Commas quoted inside an amending law are its words, not its own commas. A quotation never closed ends where the law's own next comma begins.
- **Marks printed twice** (",,", "..", "14.. Ferma restando") are left as they are, with a doubt on every edit to the article: the site mends them, or adds words lost between them, in the next version. On ordinary edits of 2021 and 2023, 88 wrong edits caught for 55 right ones flagged.
- **Lists of repeals in an annex** ("Le disposizioni di cui all'allegato 1 sono abrogate"): each row is an order; a row that is not plainly an article, a comma or an act is left with a doubt. **A name changed only for some functions** ("Con riguardo alle funzioni ...") is never applied: a person must say where it is meant.
- **Suppressed words** are printed as `(( . . . ))` until the next version, then vanish.

Scoring and explaining run offline on what `tools/fetch-corpus.ts` has cached in `.data/build`. Units not yet downloaded are left out of the totals.

## Conversion laws

- **Conversion and other changes.** A law amended by a decree-law may be amended by others before the conversion. The converted edits are made on the text before the decree-law, and the difference is carried into the text in force the day before, paragraph by paragraph and word by word. If both changed the same words, the conversion's stay and a doubt names the others.
- **Marks in the annex.** Between «...» the annex prints the decree-law's own « and » as straight marks. One left without its fellow in the new text is written as the decree-law writes it, with a doubt.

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

```bash
node tools/daily.ts 2023-02-24
```

```bash
SHOW=10 TEXT=1 node tools/compare-gazzetta.ts --offline --every 21 2021 2022 2023
```

`daily.ts` refuses dates after the cutoff; `--live` lifts that and is not for builders. Two Gazzetta pages must never be used, because the site updates them after publication: "Atto completo" (`/atto/stampa`, `/atto/vediMenuHTML`) prints articles added by a later conversion law, and the act's cover page (`caricaDettaglioAtto`) names later laws.

## How edits are counted

Each "(con l'art. ...)" of an editors' note is one edit, counted once:

| Note | Where it counts |
| --- | --- |
| Ordinary change | The act that has it, on the day the change applies |
| Decree-law, "convertito con modificazioni" | The conversion law, on the day after its publication |
| Decree-law, whose source comma is not in the decree-law as published | The conversion law, which added that comma |
| Decree-law, an edit that waits for the conversion | The conversion law, dated once that law is published |
| Conversion law, "la conversione" | Not counted: it repeats the note above. Counted once if the decree-law's list lacks it |
| Conversion law, "di conversione ... la modifica" | The conversion law, as an edit to the decree-law's own text |
| Repeal of a whole act | One edit, exact only if every article is |
| "che «...»", with no change ordered | Not counted; the number is in `left` |

Two acts may change one article on the same day, and the official text of that day holds both. `tools/score.ts` first judges each act alone, then judges the wrong ones again on the text the acts of that day give together, in the order of publication (`src/same-day.ts`). Right together is right for each, with the doubts of all. In use, an act read alone does not know the other.

`left` gives the number of notes not counted, by reason. `exact` compares the text as shown on both sides. `level` is the same count after levelling. `silentMarks` is the part of `silent` that differs only by those marks. `unproven` is a right result that was already in the official text the day before: it stays in the total and is not `exact`. `editorOnly` and `missed` are parts of the wrong ones, not extra. `unseen` are edits not read, with no doubt naming that article, or the act without an article. Edits that only the engine reads are counted once (`unlisted`).
Decree-laws never converted are checked on the day they lapse (`lapse`), without weight, since no list orders that change.

## Hold-out log

What builders saw from after 31 December 2023, recorded so that the final check can set it aside.

| When | What | Consequence |
| --- | --- | --- |
| 30 December 2026 | While exploring the Gazzetta site, a builder opened two pages for D.L. 215/2023 that are updated after publication. They showed the number of its 2024 conversion law and the numbers of the articles that law added, not read further. The files were deleted. | Report D.L. 215/2023 and its conversion law separately in the final check. |
| 30 December 2026 | Normattiva's front matter for a decree-law names its conversion law even in texts dated earlier, so cached files for late 2023 may name 2024 laws. | `parseAkn` drops the note. |
| 30 December 2026 | The editors' lists in cached files of late-2023 decree-laws say that an early-2024 law converted them. The builder of the counting saw that these notes exist and read no text from 2024. | Those notes are not scored (`left`, "convertito dopo la data limite"). |

## Dates

Each edit has a `date`, the day the official text shows it, and `applies` when it applies on another day. A change of words shows from the act's entry into force, with a note. A repeal, and what "enters into force" later, shows on its own day. An edit that waits for an event has `pending`, with the condition quoted.

```bash
node tools/dates.ts 2021 2022 2023
```

This compares entry into force with the date Normattiva prints, which the engine never reads. `tools/deferred.ts` counts how the official texts treat later dates.

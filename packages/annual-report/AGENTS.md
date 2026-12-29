# Working on the annual-report engine

TypeScript, run directly by Node 22 (`--experimental-strip-types`): no enums, no parameter properties, no namespaces; import with `.ts`. `src/` is isomorphic: no Node APIs there, it is bundled into a browser page. Runtime dependency: `fflate` only.

Read first: `src/engine.ts` (Ctx, RuleSet, `ctx.add`), `src/dts.ts`, `src/ixbrl.ts`, `src/package.ts`, `src/findings.ts`, `src/layout-types.ts`.

- Data lives outside Git in `/home/user/ar-data` (`AR_DATA`): `suite/` ESMA conformance suite, `base/` compiled taxonomies, `cache/http` taxonomy files, `dev/packages` real FY2025 reports for development, `venv/bin/arelleCmdLine` Arelle, `suite_doc.txt`, `manual.txt` (ESEF Reporting Manual), `ifrs18_guidance.txt`.
- Commands: `npm run suite -- [testcase] [-v]`, `npm run check -- <file>`, `npm test`, `npm run typecheck`.
- **Never** put a company name, LEI or a finding about a company in Git: not in code, tests, comments or fixtures. Tests use invented companies. Never special-case a dev report or a suite file: implement the rule the manual states.
- **Never** download reports, and never touch `/home/user/ar-sealed`. The sealed test is chosen from other companies; you get totals only.
- Do not copy code from Arelle or any product. Reading public rules, or comparing outputs with Arelle, is fine.
- Never guess in accounting judgements: emit "needs the company" instead. A false alarm costs more than a miss.
- Only edit the files you own. If you need a change elsewhere, make it only if tiny and backwards compatible, and report it. Do not commit or push; the lead does.
- Machine is shared by several agents (4 CPUs): keep any command under a minute, no more than 2 parallel processes, scratch files in your own `/tmp/<name>` folder.
- Report back in under 300 words: what works, measured numbers, what does not work yet.

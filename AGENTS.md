# Working on Stranded

Stranded is open source: public, under the Apache License 2.0. It builds its CLI from its own harness, so a change in `.harness/src/` affects this repository and every project made with `stranded init`. Read [CONTRIBUTING](CONTRIBUTING.md) for the steps, the [quickstart](QUICKSTART.md) for use and the [technical design](docs/architecture/TECHNICAL_DESIGN.md) for how it works.

## Before you start

- Run `git fetch` and look at open pull requests, worktrees and `origin/main`. Someone may already have done the work, or changed the code under it.
- Use one branch and one worktree for each agent. Leave other people's worktrees and uncommitted files alone.
- Everything here is public, including closed pull requests and their commits. Deleting a branch does not hide them. Keep private code, client names, personal paths and business plans out.
- Only work that belongs to Stranded goes into this repository. Other products get their own.

## Rules that came from real failures

- **Agents must not change what judges them.** Gate scripts, test runner settings, CI, hooks and agent instructions are protected. Read a command as a shell would: folders, quotes, preloads, links and missing file extensions all hid ways around the first version. Keep new tricks in `gate-tricks.test.ts`.
- **Judge every commit that can land,** also one that was combined again because `main` moved.
- **Give a reviewer clear grounds to refuse.** Broken specification, decision or existing feature, tests that prove nothing, or a serious security hole. The rest is a note for the owner. Reviewers need the earlier reviews, or they undo each other's requests and pay for it each time.
- **Try real tools, not only stand-ins.** Fake CLIs hid that Codex could not write any file on macOS, and that its default model is refused for ChatGPT accounts.
- **Do not rely on what the system happens to show.** macOS 27 hides the environment of Apple's programs. Record what you need, such as a process number.
- **Fail closed.** An unknown cost is not free, a shortened report is not an approval, and an unreadable answer is a refusal.

## Tests

- Prove a fix: show the test failing without it. Compare an unexpected failure with an untouched copy of `main` before you explain it.
- A test must create its condition and not wait for speed or luck. One test needed 20 requests within a second and stopped unrelated pull requests.
- Some tests search the home and temporary folders. Point `HOME` and `TMPDIR` at empty folders to keep them fast. On macOS, run the browser tests with `CI=1` once, so that they fetch their own browser.
- The full suite starts thousands of processes. Split test files into at most three groups with `--test-concurrency=2`. When the machine is overloaded, tests fail by time limit alone: stop, and let CI decide.
- No paid model calls in tests or CI. State the cost and a limit before a paid run, and get the owner's approval.

## Pull requests

- `main` accepts squash merges only, with both CI jobs green on the latest `main` and every review comment resolved. Do not resolve a comment just to get past the rule, and do not use administrator rights.
- Merge only what the owner asked for, one at a time, and only the exact commit that passed.
- Keep `@types/node` on the oldest Node version in `engines`. Keep `openai` on the version that `@strands-agents/sdk` accepts.
- Say what you ran, what failed and what nobody checked.

## Measuring

Use the [benchmark](docs/BENCHMARK.md). Run one mode at a time on a quiet machine, record the load, and give both sides the same model, limits and hidden tests. One run is an indication, not proof. A better score on the project that revealed a fault shows that the fault is gone, and nothing more.

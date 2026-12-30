---
id: "ADR-0008"
status: proposed
created: "2026-12-29"
decision_date: null
decision_makers: []
supersedes: []
superseded_by: null
related: [PRD-0004, ADR-0006]
---

# ADR-0008 — Check several landing candidates at once

A first version follows this proposal, with the setting off by default. The project owner has not decided yet.

## Context and decision drivers

In [ADR-0006](ADR-0006-coordinate-roadmap-runs-with-an-event-journal-and-a-landing-queue.md) one combined commit is checked at a time. That limits a run to the batch size divided by the time of one combined check, however many agents work on it. Larger batches help, but they are harder to review and fail more often.

The drivers, most important first:

1. The integration branch still moves only to a commit that itself passed setup, checks and review.
2. A crash still loses nothing and lands nothing twice.
3. More finished features land per hour when checks are slow.
4. Little is spent on work that is thrown away, above all on paid reviews.

## Options considered

| Option | Benefits | Costs and risks |
| --- | --- | --- |
| Keep one candidate at a time | Simplest, and no check is wasted | Queue time grows with the number of features. More agents do not help |
| Larger batches only | No new code | One review covers more changes, and one bad feature holds up more good ones |
| Check independent batches side by side, then merge them | No candidate waits for another | The merged result was never checked, which breaks the first driver |
| Build each candidate on the one before and check them together | Each commit that lands was itself checked. Landing is as strict as before | A failure throws away every check built on it. Several setups and checks run at once on one machine |

## Decision and rationale

Propose the last option as a setting, `lanes`, from 1 to 16. The default is 1, which checks one candidate at a time as before.

- The first candidate is built on the tip, the second on the first, and so on. All are checked at the same time.
- They land strictly in order, each with the same compare-and-swap. Only the first may land, and only after its own checks and review passed.
- If one fails, those built on it are discarded and built again on what landed.
- A paid review starts only when the checks of that candidate and of all before it have passed. A review can still be wasted if an earlier review rejects.
- The journal records discarded checks and reviews, and the report counts them.

**Unreliable checks.** One false failure would now discard several candidates. A failed candidate is therefore checked once more on the same commit, while its features are also tried alone. If the second run passes, that result counts, because a complete run passed on exactly that commit. The report lists it and the reviewer is told. This applies with one lane too. The commit made with `--merge` gets no second try.

## Consequences

Measured with simulated agents, a combined check that sleeps for 5 seconds, 48 features and batches of up to 8, on a shared machine with 4 cores. Each figure is the median of three runs. Failing features break only the combined check, and their developer corrects them once told.

| Features that fail | 1 lane | 2 lanes | 4 lanes | Combined checks with 1, 2 and 4 lanes |
| --- | --- | --- | --- | --- |
| 0% | 45.3 s | 29.6 s | 20.4 s | 7, 7, 7 |
| 5% | 77.2 s | 56.1 s | 42.4 s | 12, 14, 18 |
| 15% | 94.7 s | 71.6 s | 70.9 s | 16, 21, 32 |

One run each with 200 features and 5% failing took 255 s with one lane and 137 s with four. It ran 44 and 61 combined checks. Of the 61, 25 were discarded.

- A check that does real work showed no measurable gain. Three months of Hono with a scripted developer, its real setup, build and test suite, and 4 processors took 15.8 and 15.1 minutes with one lane, 14.7 and 15.4 with two. In that version, checks of finished work also waited behind the setup of features that had not started. That is corrected, and the comparison has not been repeated.
- In the simulation, two lanes helped in every case. At 15% failing, four lanes were no faster than two and ran half as many checks again.
- Lanes do not help when the queue is mostly empty, when features wait for each other in a chain, or when checks already use the whole machine. A check that sleeps hides that last case.
- Candidates form as features finish, so more lanes can mean smaller batches and more paid reviews. At 15% there were 8, 9 and 10 landing reviews.
- A discarded check finishes its current command before it stops, and keeps its lane until then.
- An intermittent failure can land if the second run passes and the reviewer accepts it.
- The second run costs time when a failure is real. At 5% with one lane, runs took about 7 seconds longer than before this change.
- The landing code is harder to follow. It has more states than a single candidate did.

## Verification and review

- Tests cover a bad candidate in the middle, two features that break only together across lanes, a stop during reviews, a spending limit and a crash.
- After each run, a separate check compares every position of the branch in Git with the recorded passing checks.
- `LANES=3 npm --prefix .harness run stress -- 250` stops the controller at random points.
- `npx tsx tests/roadmap-measure.ts 48 5 1,2,4 0,5,15 3 8 48`, run in `.harness`, repeats the table.

**Not proven:** real checks that compete for the same processor, disk or ports, and any run with paid models.

Revisit this decision if:

- discarded checks are a large part of all checks on a real roadmap;
- discarded reviews cost a noticeable part of a run;
- real roadmaps need more than one lane so often that the default should change.

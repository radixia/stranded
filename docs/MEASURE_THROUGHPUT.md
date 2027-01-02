# Measure accepted changes per person per week

[PRD-0004](../.project/prds/PRD-0004-build-a-roadmap-of-approved-features-at-once.md) sets a target for the live roadmap: 3 times the accepted changes per person per week, four weeks before against four weeks after. This command reads the Git history of a local clone and reports both rates. It changes nothing and needs no network.

```sh
npm --prefix .harness run measure -- --repo PATH \
  --before 2026-03-02..2026-03-30 --after 2026-03-30..2026-04-27 \
  --people 4 --people-after 5
```

Dates are UTC. The end is the first day after the window, so both windows above have 28 days. You give the number of people, and part-time work can be a fraction such as `3.5`. Without `--people-after`, both windows use `--people`. Add `--json` for JSON, `--branch` if the main branch is not called `main`, and `--grace` to follow reverts for another number of days than 14.

## What counts as one change

| On the main branch | Counted as |
| --- | --- |
| Squash merge | One change |
| Merge commit, with any number of commits behind it | One change |
| Rebase merge | One change. Git keeps no link between its commits, so neighbours are joined when they have the same committer, are at most 10 seconds apart, were written before they were committed and have no pull request number |
| Any other single commit | One change. The report warns when these are more than a fifth of the total |
| Merge of `main` into the branch that then became `main`, as `git pull` and `stranded roadmap run --merge` can create | Nothing itself. The changes it brings from the earlier `main` are counted one by one |

A change belongs to the window that contains its commit date. For work pushed without a merge, that can be earlier than the push.

## What is not accepted

- **Reverted changes.** A change does not count if it is reverted before its window ends or in the 14 days after. If fewer days have passed since the after window, both windows get that shorter time. Reverting the revert makes the change count again. A revert is matched by commit hash, pull request number or title. Reverting only some commits of a merge or a rebase merge leaves the change accepted.
- **Reverts themselves, dependency updates, releases, commits by bot accounts and commits that change no file.** Each has its own figure. They are recognised by title and author name, so unusual wording can be missed.

If your coding agents commit under a bot account, their work is left out and the rate is too low. The report warns when bots made more than a fifth of the changes.

## Read the result

The report gives the median and 90th percentile of changed lines, added plus removed, for both windows. Every text file counts, including lock files and generated code. A warning appears when the median falls by a third or more, because splitting work into smaller pieces raises the count without delivering more.

The command refuses windows that overlap, end in the future or start before a shallow clone's history. Run `git fetch` first: the command itself can only warn that the local branch may be out of date.

Comparing four weeks with four other weeks is an observation. It does not show that Stranded caused a difference.

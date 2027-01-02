# Contributing to Stranded

Stranded is open source under the [Apache License 2.0](LICENSE), and contributions come under the same license. The repository is public, including closed pull requests: never push credentials, client data or code that you may not share.

Start with the [architecture overview](docs/architecture/OVERVIEW.md), the [quickstart](QUICKSTART.md) and the [implementation plan](docs/IMPLEMENTATION_PLAN.md). Stranded builds its CLI from the same controller used for development. A change to `.harness/src/` can affect both this repository and every newly generated project.

## Choose a change

Check the [backlog](.project/issues/todo/) and existing GitHub issues first. Use GitHub issues for discussion and bug reports. Track accepted work in one [project issue](docs/PROJECT_WORKFLOW.md) and cross-reference its ID in the pull request. Keep the issue's status in its folder. Add a PRD for significant user requirements or an ADR for a consequential technical choice.

## Develop and review

1. Start with an up-to-date, clean `main`. For harness-driven development, [run Stranded on itself](QUICKSTART.md#develop-stranded-with-stranded), review the specification and use the resulting local review branch. For manual edits, create a focused topic branch.
2. Keep the shared controller in `.harness/src/`, command behavior in `src/cli.mjs` and generated defaults in `.harness/templates/`. When adding a runtime file, update the explicit list in `scripts/build.mjs`. Preserve the historical `HARNESS.md`.
3. Add a regression test for behavior changes. Update the quickstart for user-facing changes and explain any changes to the sandbox, credentials or Git promotion rules.
4. Run the checks below. Review the diff, including the lockfile and any generated configuration, before pushing your branch and opening a pull request.

## Verify locally

Use Node.js 22.21 or later, Git, npm and the platform sandbox. Run these commands from the repository root.

```sh
npm run harness:setup
npm run harness:check
npm run typecheck
npm test
npm run test:smoke
git diff --check
```

On Ubuntu, a `bwrap: setting up uid map: Permission denied` error can mean the host restricts user namespaces. Consult the [Ubuntu AppArmor guidance](https://documentation.ubuntu.com/release-notes/24.04/) and use a host where Bubblewrap is allowed. The disposable CI runner checks Bubblewrap first and loads a profile specific to `/usr/bin/bwrap` only if necessary. Keep the write sandbox enabled.

The full suite starts thousands of processes. [AGENTS.md](AGENTS.md) has notes on running it on a busy machine, and the working rules of this repository.

The smoke test needs registry access and creates disposable Git repositories. It uses simulated agents and test approval. Keep real credentials and paid calls out of CI. Review the [security policy](SECURITY.md) before sharing logs.

## Inspect the package

```sh
npm run build
npm pack --pack-destination dist
tar -tzf dist/stranded-*.tgz
```

Expect the CLI, package metadata, README and license. Use an empty target to test initialization. Never add private settings, transcripts or installed dependencies to the payload. CI on `main` stores an archive and checksum for seven days. The package is not on the npm registry. `"private": true` in `package.json` only prevents publishing it by accident.

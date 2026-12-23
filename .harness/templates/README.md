# Your Stranded harness

Run these commands from the project root using Node.js 22.21 or later.

```sh
npm --prefix .harness ci --ignore-scripts
npm --prefix .harness run typecheck
npm --prefix .harness start -- --check
```

Before a live run, review `harness.yaml`. The starter assumes a clean Git branch named `main`, an npm lockfile and a working root `npm test`. Adapt the branch, setup and each role's commands to this project. A command is an argument array. Use `setup: []` if setup is unnecessary. The check command validates configuration and sandbox startup only.

Review and commit the generated files before running a feature. Keep `.env` and credentials private. The sandbox restricts writes but allows network access and host reads. Use trusted projects only.

For native agents, set `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` and use the following command. Live models may incur charges.

```sh
npm --prefix .harness start -- --profile pure_strands "Describe your feature"
```

For the default hybrid profile, start `./.harness/start-herdr.sh` in another terminal. Configure Claude Code, Codex and the Anthropic key. Review the architect's proposal in the controller terminal. Success creates a local review branch. Only an explicit `--merge` requests a fast-forward of the base. The controller never pushes.

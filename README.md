# Stranded

Stranded runs a human-approved development workflow with the Strands TypeScript SDK. You can use Herdr for interactive work, run Claude Code, Codex or Antigravity headlessly, or use native Strands agents.

Start with the [quickstart](QUICKSTART.md). The [original proposal](HARNESS.md) is preserved verbatim for context. Its code snippets and setup commands predate this implementation.

## What happens during a run

1. An architect proposes a Markdown specification. You review it in the controlling terminal and approve it with `y`.
2. The controller records the approved text at `docs/architecture/current-spec.md` in a temporary Git checkout. Backend and UI work start concurrently from that same commit.
3. The controller commits each implementation before its checks. Failed checks return diagnostics to the relevant role. Developers cannot change the approved specification.
4. QA merges both successful revisions in another temporary checkout, reruns the integration checks and requests a verdict bound to that exact commit. The controller rejects missing, stale or malformed approvals and dirty checkouts.
5. The verified commit is available on a local `stranded/<id>` branch. With `--merge`, the controller also fast-forwards the clean base branch if it still points at the initial commit. It never pushes.

Fresh detached worktrees live under `~/.codex/worktrees/stranded-*/`. Normal completion and handled failures remove only this run's temporary checkouts. A failed run before publication discards its temporary work. An interrupted process may leave directories listed by `git worktree list`.

## Development

Use Node.js 22.21 or later, Git, npm and an available write sandbox. Run these commands from the repository root.

```sh
npm run harness:setup
npm run typecheck
npm test
npm --prefix .harness run smoke
```

The test suite uses temporary repositories, simulated agents and the installed Strands SDK. The smoke test also downloads locked npm dependencies in fresh checkouts and runs the shipped checks with stand-in executables. Neither requires provider credentials.

The controller lives in [pipeline.ts](.harness/pipeline.ts). [harness.yaml](.harness/harness.yaml) configures the roles and gates. [runner.ts](.harness/runner.ts) and [strands-coder.ts](.harness/strands-coder.ts) handle the CLI and native runtimes. [process.ts](.harness/process.ts) defines the write boundary, and [git.ts](.harness/git.ts) manages snapshots and promotion.

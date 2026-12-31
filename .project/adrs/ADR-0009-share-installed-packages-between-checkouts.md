---
id: "ADR-0009"
status: accepted
created: "2026-12-30"
decision_date: "2026-12-31"
decision_makers: [aletheia]
supersedes: []
superseded_by: null
related: [PRD-0004, PRD-0005, ADR-0006, ADR-0007]
---

# ADR-0009 — Share installed packages between checkouts

The project owner accepted this on 2026-12-31. It is built for roadmap runs, with the differences listed under *What was built*.

## Context and decision drivers

Each open feature has a checkout with its own installed packages. In a replay of a real project that was about 770 MB for each checkout, and the disk filled after 4.3 minutes. Two hundred such checkouts would need about 150 GB. A shared download cache makes the installation faster but does not reduce this.

The drivers, most important first:

1. No feature can change the packages another one uses.
2. A feature that adds a dependency is checked with that dependency.
3. Disk use grows with the changes, not with the number of agents.
4. The same settings work on Linux, macOS and AgentCore.

## Options considered

Measured on 2026-12-30 on Linux 6.18 with ext4, with a small Next.js 16.5.3 project whose packages take 396 MB in about 12,000 files. One run each.

| Option | Time | New disk | `next build` | Risk |
| --- | --- | --- | --- | --- |
| Full copy | 887 ms | 394 MB | 5.9 s | Fills the disk |
| Hard links | 94 ms | 3 MB | 5.5 s | Writing to a file in place changes it for every feature |
| One read-only copy | not measured | none | 5.3 s | Tools that write inside `node_modules` fail |
| Overlay: a read-only base and a private layer for changes | 22 ms | 0 MB | 6.1 s | Linux only. Needs user namespaces |

In the overlay, a changed file and a new folder stayed in the private layer and the base did not change.

## Decision and rationale

Use the overlay on Linux, behind one interface with a different implementation where it is not available.

- **Base.** Setup runs once for each combination of lockfile, package manifests, package manager settings, setup commands, Node version and platform. The result becomes a read-only base named after the hash of these.
- **Checkout.** Every step and check sees the base through its own private layer. The layer goes when the checkout goes.
- **New dependencies.** A feature that changes the lockfile gets a new base. Features with the same lockfile share it. The combined commit uses the base of its own lockfile.
- **macOS.** Clone the files with the copy-on-write of APFS. It has not been measured.
- **AgentCore.** Each worker has its own disk, so nothing is shared. Put the base in the worker's image or fetch it as one archive.
- **Elsewhere.** Without user namespaces or copy-on-write, make a full copy and lower the number of open checkouts to what fits.
- **Disk limit.** Before opening a checkout, the controller compares the free space with what checkouts have used so far. If it does not fit, the feature waits instead of failing the run. Bases that no open checkout uses are removed, oldest first.

Build output such as `.next` stays private to each checkout. It took 20 MB here. Sharing it could carry the result of one feature into another.

### What was built

- Linux, macOS and the full copy are built, for `node_modules` folders. AgentCore is unchanged: each worker still installs its own.
- Not every project can share. If install scripts of the project itself, or a build during setup, could read files outside the key, every checkout runs setup as before. The owner can list those files.
- The lasting layer belongs to one command at a time, because the kernel does not support two mounts that write to one layer. A second command in the same checkout sees the packages, and what it writes there is thrown away.
- Commands in the Linux sandbox now have no capabilities. Before, a command of a controller that ran as root could make the disk writable again.
- `node_modules` is a mount, so a command can empty it but not delete it.

## Consequences

- Two hundred checkouts of the replayed project would need one base of about 770 MB for each lockfile, plus what each feature writes.
- Install scripts of packages run once for each base, not for each feature.
- The sandbox must mount the layer before it starts the command, which adds a step to security code. Bubblewrap 0.9.0, installed here, has no overlay option of its own.
- Processor and memory become the next limit. `next build` and test suites use several processors each.

## Verification and review

Measured on 2026-12-31 on Linux with 24 features at once, simulated agents, the packages of the same Next.js project and a disk of 2.6 GB:

| Version | Result | Most disk used |
| --- | --- | --- |
| Before | Stopped with a full disk, nothing landed | 2,454 MB |
| Shared packages | All 24 landed in 95 s | 683 MB |
| Sharing turned off, 10 features | Features waited for room, and all 10 landed in 314 s | 2,038 MB |

With npm and three small tools, the second checkout was ready in 29 ms instead of 1.4 s. `npm ci`, `npm install` of another version, vitest, esbuild and TypeScript worked in a layer, and `pnpm install` too. One run each.

The first, second and fourth check below are automated tests. The third is not done: the disk test above stands in for it.

- Two features change the same package file at the same time. Neither sees the other's change and the base keeps its hash.
- A feature adds a dependency and lands. Its checks used the new base.
- The replayed project runs to the end with the disk that filled before.
- A nearly full disk makes features wait, and the run ends.

Revisit this decision if a common package manager does not work on an overlay, or if most features change the lockfile.

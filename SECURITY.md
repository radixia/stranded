# Security policy

## Report a vulnerability

Contact the repository owner privately through an established direct channel. Keep suspected vulnerabilities, credentials and exploit details out of GitHub issues, pull requests and CI logs. If a credential was exposed, revoke it with the provider before sharing a redacted report.

Include the affected commit or CLI version, operating system, Node version, profile, expected behavior, observed impact and a minimal reproduction using synthetic data. Describe any unexpected changes to Git references, credential access or writes outside a worktree. The current development branch is the maintenance target. No older releases have a separate support policy.

## Run the harness safely

- Use trusted repositories, commands and agent tools. The sandbox limits writes. Processes can still read host files and use the network. On macOS, Codex runs without its own sandbox inside this one, so its commands can use the network too. Isolate unfamiliar projects in a separate environment without credentials.
- Review generated configuration, project scripts and dependency changes before execution. Store provider keys in a private environment or ignored `.harness/.env`. Never enter real keys in examples, issue records or prompts.
- Approve only specifications you understand. Review the verified local branch before merging. Treat generated code, model responses and test logs as untrusted input.
- Keep CI credential-free for model providers. Workflows use read-only repository permissions and pin actions to commit IDs. Review action updates and changes to the build file list carefully.

See the [technical design](docs/architecture/TECHNICAL_DESIGN.md#5-isolation-and-sensitive-data) for the execution boundaries and remaining limitations.

# PR Readiness

## PR 1: Sandbox Policy Contract and LocalSandbox Baseline

- Branch: `security/sandbox-policy-baseline`
- Title: `feat(sandbox): add policy contract and harden trusted local execution`
- Scope:
  - Add the sandbox policy contract.
  - Harden LocalSandbox path validation, environment construction, output bounds, and cleanup status.
  - Add adversarial LocalSandbox tests.
  - Document current state, threat model, and policy semantics.
- Platform support:
  - Linux/macOS: process-group termination is attempted.
  - Windows: direct-child termination is used and documented as a downgrade.
- Known limitations:
  - LocalSandbox is still trusted local execution.
  - Network isolation is modeled but not enforced in this PR.
  - Credential broker, attachment isolation, signed URLs, and runtime tool manifests are later PRs.
- Merge recommendation: draft until the listed validation commands are run in the target CI environment.

## Validation Log

Commands run locally on Windows:

```bash
npm.cmd run test:sandbox
npm.cmd run test:security
git diff --check
git status --short
```

- `npm.cmd run test:sandbox`: passed, 19 passed, 1 skipped. The skipped test is the symlink escape test because Windows symlink creation permissions vary by host policy.
- `npm.cmd run test:security`: passed, same sandbox suite coverage.
- `git diff --check`: passed. Git emitted line-ending warnings on Windows but no whitespace errors.
- `npm.cmd run typecheck:deps`: not completed in this checkout. The root script invokes POSIX-style `./apps/web/node_modules/.bin/tsc`, which `cmd.exe` cannot execute, and this fresh checkout does not have `node_modules` installed.

This PR should remain draft until maintainers or CI run the Linux typecheck and symlink test path.

## PR 2: Rootless Isolated Container Sandbox

- Branch: `security/isolated-container-sandbox`
- Title: `feat(sandbox): add rootless isolated container provider`
- Dependency: PR 1, `security/sandbox-policy-baseline`
- Scope:
  - Add the `isolated-container` sandbox provider.
  - Add container configuration parsing with digest-pinned image enforcement.
  - Add a rootless Docker/Podman runtime adapter.
  - Keep trusted local execution as the default provider.
  - Add adapter-backed unit tests that do not require Docker or Podman.
- Platform support:
  - Runtime integration requires Linux with rootless Podman or rootless Docker.
  - Windows can run the unit tests with a fake container adapter, but it cannot verify Linux namespace, cgroup, seccomp, or read-only-rootfs behavior.
- Known limitations:
  - Network `allowlist` is parsed but fails closed to no external network in this PR.
  - True container integration tests require a Linux runner.
  - No credential broker or attachment isolation is included in PR2.
- Merge recommendation: draft until Linux CI runs the container integration suite.

Commands run locally on Windows for PR2:

```bash
npm.cmd run test:sandbox
npm.cmd run test:security
git diff --check
npm.cmd run typecheck:deps
```

- `npm.cmd run test:sandbox`: passed, 27 passed, 1 skipped. The skipped test is the Windows symlink-permission-dependent LocalSandbox case inherited from PR1.
- `npm.cmd run test:security`: passed, same sandbox suite coverage.
- `git diff --check`: passed. Git emitted line-ending warnings on Windows but no whitespace errors.
- `npm.cmd run typecheck:deps`: not completed in this checkout. The root script invokes POSIX-style `./apps/web/node_modules/.bin/tsc`, which `cmd.exe` cannot execute, and this fresh checkout does not have `node_modules` installed.

This PR should remain draft until Linux CI validates rootless container behavior and TypeScript declarations.

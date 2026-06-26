# Isolated Container Sandbox

The `isolated-container` provider adds the first rootless container execution path for sandboxed task work. It is intentionally opt-in and fail-closed.

## Enablement

Set:

```bash
AGENT_SPACE_SANDBOX_PROVIDER=isolated-container
AGENT_SPACE_CONTAINER_IMAGE=registry.example/agentspace/sandbox@sha256:<digest>
```

The image must be pinned by digest by default. For local development only, maintainers may use:

```bash
AGENT_SPACE_CONTAINER_ALLOW_UNPINNED_IMAGE=true
```

## Runtime Selection

`AGENT_SPACE_CONTAINER_RUNTIME` accepts:

- `auto` (default): try rootless Podman, then rootless Docker.
- `podman`: require rootless Podman.
- `docker`: require rootless Docker.

If no rootless runtime is detected, sandbox connection fails. It does not fall back to trusted local execution.

## Security Defaults

The container runtime adapter creates a per-sandbox container with:

- rootless runtime requirement;
- no host PID namespace;
- no host IPC namespace;
- no privileged mode;
- no Docker or Podman socket mount;
- `--read-only` root filesystem;
- `--cap-drop ALL`;
- `no-new-privileges`;
- non-root user `65532:65532`;
- bounded memory, CPU, PID, and `/tmp` tmpfs;
- one writable bind mount: the task work directory;
- network disabled by default.

## Configuration

- `AGENT_SPACE_CONTAINER_WORKDIR`: container mount path, default `/workspace`.
- `AGENT_SPACE_CONTAINER_MEMORY_BYTES`: default `536870912`.
- `AGENT_SPACE_CONTAINER_CPUS`: default `1`.
- `AGENT_SPACE_CONTAINER_PIDS_LIMIT`: default `128`.
- `AGENT_SPACE_CONTAINER_TMPFS_BYTES`: default `67108864`.
- `AGENT_SPACE_CONTAINER_NETWORK_MODE`: `none`, `allowlist`, or `unrestricted`; default `none`.

`allowlist` is reserved for the later network-isolation PR. In this PR it is treated as no external network by the CLI adapter, so it fails closed instead of silently becoming unrestricted.

## Known Limitations

- This PR adds the provider and adapter contract, but CI still needs a Linux runner with rootless Podman or Docker to run true container integration tests.
- Network allowlists require the later controlled-egress implementation.
- Container image supply-chain policy is documented and enforced for digest pinning, but image building/signing remains deployment-owned.
- `LocalSandbox` remains trusted local execution and is not upgraded into a malicious-code boundary by this PR.

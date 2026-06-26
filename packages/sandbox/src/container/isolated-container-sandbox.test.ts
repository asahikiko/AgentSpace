import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CONTAINER_ALLOW_UNPINNED_IMAGE_ENV, CONTAINER_IMAGE_ENV, IsolatedContainerSandbox } from "../index.ts";
import type { ExecCommand, ExecResult, SandboxConnectOptions } from "../types.ts";
import type {
  ContainerHandle,
  ContainerInspection,
  ContainerRuntimeAdapter,
  ContainerRuntimeStatus,
  ContainerSandboxSpec,
} from "./container-runtime.ts";

class FakeContainerRuntimeAdapter implements ContainerRuntimeAdapter {
  readonly calls: string[] = [];
  createdSpec: ContainerSandboxSpec | undefined;
  lastExec: ExecCommand | undefined;

  async detect(): Promise<ContainerRuntimeStatus> {
    this.calls.push("detect");
    return { available: true, runtime: "podman", rootless: true };
  }

  async create(spec: ContainerSandboxSpec): Promise<ContainerHandle> {
    this.calls.push("create");
    this.createdSpec = spec;
    return { id: "container-test-id", name: spec.name, workDir: spec.config.containerWorkDir };
  }

  async exec(handle: ContainerHandle, command: ExecCommand): Promise<ExecResult> {
    this.calls.push(`exec:${handle.id}`);
    this.lastExec = command;
    return {
      stdout: "ok",
      stderr: "",
      exitCode: 0,
      durationMs: 1,
      timedOut: false,
      terminationReason: "completed",
    };
  }

  async stop(handle: ContainerHandle): Promise<void> {
    this.calls.push(`stop:${handle.id}`);
  }

  async destroy(handle: ContainerHandle): Promise<void> {
    this.calls.push(`destroy:${handle.id}`);
  }

  async inspect(handle: ContainerHandle): Promise<ContainerInspection> {
    this.calls.push(`inspect:${handle.id}`);
    return { id: handle.id, state: "running", image: "test" };
  }
}

function buildOptions(workDir: string, adapter: ContainerRuntimeAdapter): SandboxConnectOptions {
  return {
    runtimeId: "runtime-isolated-test",
    workDir,
    env: {
      [CONTAINER_IMAGE_ENV]: "node:24-bookworm-slim",
      [CONTAINER_ALLOW_UNPINNED_IMAGE_ENV]: "true",
    },
    containerRuntimeAdapter: adapter,
  };
}

test("IsolatedContainerSandbox provisions through the container adapter and executes in the container workdir", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "agent-space-isolated-container-"));
  const adapter = new FakeContainerRuntimeAdapter();

  try {
    const sandbox = await IsolatedContainerSandbox.connect(buildOptions(workDir, adapter));
    assert.equal(sandbox.id, "container-test-id");
    assert.equal(sandbox.status, "active");
    assert.equal(adapter.calls[0], "detect");
    assert.equal(adapter.calls[1], "create");
    assert.equal(adapter.createdSpec?.config.networkMode, "none");

    const result = await sandbox.exec({ command: "node", args: ["--version"], cwd: "subdir" });
    assert.equal(result.stdout, "ok");
    assert.equal(adapter.lastExec?.cwd, "/workspace/subdir");

    await sandbox.stop();
    await sandbox.stop();
    await sandbox.destroy();
    await sandbox.destroy();
    assert.deepEqual(adapter.calls.filter((call) => call.startsWith("stop:")), ["stop:container-test-id"]);
    assert.deepEqual(adapter.calls.filter((call) => call.startsWith("destroy:")), ["destroy:container-test-id"]);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("IsolatedContainerSandbox fails closed when no rootless runtime is available", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "agent-space-isolated-container-unavailable-"));
  const adapter: ContainerRuntimeAdapter = {
    async detect() {
      return { available: false, rootless: false, diagnostic: "no rootless runtime" };
    },
    async create() {
      throw new Error("should not create");
    },
    async exec() {
      throw new Error("should not exec");
    },
    async stop() {},
    async destroy() {},
    async inspect() {
      return { id: "missing", state: "missing", image: "missing" };
    },
  };

  try {
    await assert.rejects(
      () => IsolatedContainerSandbox.connect(buildOptions(workDir, adapter)),
      /no rootless runtime/,
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { connectSandbox } from "./factory.ts";
import { CubeSandbox } from "./cube/cube-sandbox.ts";
import {
  CUBE_EXPERIMENTAL_ENABLE_ENV,
  LEGACY_CUBE_API_KEY_ENV,
  LEGACY_CUBE_API_URL_ENV,
  LEGACY_CUBE_TEMPLATE_ID_ENV,
  LEGACY_SANDBOX_PROVIDER_ENV,
} from "./cube/cube-config.ts";
import { LocalSandbox } from "./local/local-sandbox.ts";
import { IsolatedContainerSandbox } from "./container/isolated-container-sandbox.ts";
import type { ContainerHandle, ContainerInspection, ContainerRuntimeAdapter, ContainerRuntimeStatus, ContainerSandboxSpec } from "./container/container-runtime.ts";

test("connectSandbox defaults to the local provider", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "agent-space-sandbox-local-"));

  try {
    const sandbox = await connectSandbox({
      runtimeId: "runtime-local",
      workDir,
      env: {},
    });

    assert.ok(sandbox instanceof LocalSandbox);
    assert.equal(sandbox.status, "active");
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("connectSandbox maps trusted-local to LocalSandbox", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "agent-space-sandbox-trusted-local-"));

  try {
    const sandbox = await connectSandbox({
      runtimeId: "runtime-trusted-local",
      workDir,
      provider: "trusted-local",
      env: {},
    });

    assert.ok(sandbox instanceof LocalSandbox);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("connectSandbox provisions an isolated container sandbox when selected", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "agent-space-sandbox-isolated-container-"));
  const adapter: ContainerRuntimeAdapter = {
    async detect(): Promise<ContainerRuntimeStatus> {
      return { available: true, runtime: "podman", rootless: true };
    },
    async create(spec: ContainerSandboxSpec): Promise<ContainerHandle> {
      return { id: "container-id", name: spec.name, workDir: spec.config.containerWorkDir };
    },
    async exec() {
      return { stdout: "", stderr: "", exitCode: 0, durationMs: 1, timedOut: false };
    },
    async stop() {},
    async destroy() {},
    async inspect(): Promise<ContainerInspection> {
      return { id: "container-id", state: "running", image: "test" };
    },
  };

  try {
    const sandbox = await connectSandbox({
      runtimeId: "runtime-isolated-container",
      workDir,
      provider: "isolated-container",
      env: {
        AGENT_SPACE_CONTAINER_IMAGE: "node:24-bookworm-slim",
        AGENT_SPACE_CONTAINER_ALLOW_UNPINNED_IMAGE: "true",
      },
      containerRuntimeAdapter: adapter,
    });

    assert.ok(sandbox instanceof IsolatedContainerSandbox);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("connectSandbox provisions a Cube sandbox when the provider env is cube", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "agent-space-sandbox-cube-"));
  const requests: Array<{ url: string; method: string; body: string }> = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : "";
    requests.push({ url, method, body });

    if (method === "POST" && url === "http://cube.test/sandboxes") {
      return new Response(JSON.stringify({
        templateID: "tpl-demo",
        sandboxID: "sbx-demo",
        clientID: "client-demo",
        envdVersion: "test",
        domain: "cube.app",
      }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method === "POST" && url === "http://cube.test/sandboxes/sbx-demo/snapshots") {
      return new Response(JSON.stringify({
        snapshotID: "snap-demo",
        names: ["runtime-cube"],
      }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method === "POST" && url === "http://cube.test/sandboxes/sbx-demo/pause") {
      return new Response(null, { status: 204 });
    }

    if (method === "DELETE" && url === "http://cube.test/sandboxes/sbx-demo") {
      return new Response(null, { status: 204 });
    }

    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }) as typeof fetch;

  try {
    const sandbox = await connectSandbox({
      runtimeId: "runtime-cube",
      workDir,
      env: {
        [LEGACY_SANDBOX_PROVIDER_ENV]: "cube",
        [CUBE_EXPERIMENTAL_ENABLE_ENV]: "true",
        [LEGACY_CUBE_API_URL_ENV]: "http://cube.test",
        [LEGACY_CUBE_API_KEY_ENV]: "dummy",
        [LEGACY_CUBE_TEMPLATE_ID_ENV]: "tpl-demo",
      },
    });

    assert.ok(sandbox instanceof CubeSandbox);
    assert.equal(sandbox.status, "active");
    assert.match(requests[0]?.body ?? "", /"templateID":"tpl-demo"/);

    const snapshotId = await sandbox.snapshot();
    assert.equal(snapshotId, "snap-demo");

    await sandbox.stop();
    assert.equal(sandbox.status, "hibernated");

    await sandbox.destroy();
    assert.equal(sandbox.status, "stopped");
  } finally {
    globalThis.fetch = originalFetch;
    await rm(workDir, { recursive: true, force: true });
  }
});

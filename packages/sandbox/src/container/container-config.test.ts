import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import {
  CONTAINER_ALLOW_UNPINNED_IMAGE_ENV,
  CONTAINER_IMAGE_ENV,
  CONTAINER_MEMORY_BYTES_ENV,
  CONTAINER_NETWORK_MODE_ENV,
  CONTAINER_RUNTIME_ENV,
  CONTAINER_WORKDIR_ENV,
  isPinnedImageReference,
  resolveIsolatedContainerSandboxConfig,
} from "../index.ts";
import type { SandboxConnectOptions } from "../types.ts";

const PINNED_IMAGE = "registry.example/agentspace/sandbox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function buildOptions(env: NodeJS.ProcessEnv = {}): SandboxConnectOptions {
  return {
    runtimeId: "runtime-container-test",
    workDir: "/tmp/agent-space-container-test",
    env,
  };
}

test("isPinnedImageReference requires a sha256 digest", () => {
  assert.equal(isPinnedImageReference(PINNED_IMAGE), true);
  assert.equal(isPinnedImageReference("registry.example/agentspace/sandbox:latest"), false);
  assert.equal(isPinnedImageReference("registry.example/agentspace/sandbox:node24"), false);
});

test("resolveIsolatedContainerSandboxConfig requires an explicit pinned image", () => {
  assert.throws(
    () => resolveIsolatedContainerSandboxConfig(buildOptions()),
    /AGENT_SPACE_CONTAINER_IMAGE/,
  );
  assert.throws(
    () => resolveIsolatedContainerSandboxConfig(buildOptions({ [CONTAINER_IMAGE_ENV]: "node:latest" })),
    /must include a digest/,
  );
});

test("resolveIsolatedContainerSandboxConfig supports explicit unpinned development images", () => {
  const config = resolveIsolatedContainerSandboxConfig(buildOptions({
    [CONTAINER_IMAGE_ENV]: "node:24-bookworm-slim",
    [CONTAINER_ALLOW_UNPINNED_IMAGE_ENV]: "true",
    [CONTAINER_RUNTIME_ENV]: "podman",
    [CONTAINER_WORKDIR_ENV]: "workspace/task",
    [CONTAINER_MEMORY_BYTES_ENV]: "268435456",
    [CONTAINER_NETWORK_MODE_ENV]: "none",
  }));

  assert.equal(config.runtimeName, "podman");
  assert.equal(config.image, "node:24-bookworm-slim");
  assert.equal(config.containerWorkDir, "/workspace/task");
  assert.equal(config.memoryBytes, 268435456);
  assert.equal(config.networkMode, "none");
  assert.equal(config.workDir, resolve(buildOptions().workDir));
  assert.equal(config.labels["agent-space.provider"], "isolated-container");
});

test("resolveIsolatedContainerSandboxConfig rejects invalid runtime and network values", () => {
  assert.throws(
    () => resolveIsolatedContainerSandboxConfig(buildOptions({
      [CONTAINER_IMAGE_ENV]: PINNED_IMAGE,
      [CONTAINER_RUNTIME_ENV]: "containerd",
    })),
    /must be auto, podman, or docker/,
  );
  assert.throws(
    () => resolveIsolatedContainerSandboxConfig(buildOptions({
      [CONTAINER_IMAGE_ENV]: PINNED_IMAGE,
      [CONTAINER_NETWORK_MODE_ENV]: "maybe",
    })),
    /must be none, allowlist, or unrestricted/,
  );
});

import { resolve } from "node:path";
import { DEFAULT_SANDBOX_TASK_TIMEOUT_MS, SANDBOX_TASK_TIMEOUT_ENV, resolveSandboxTaskTimeoutMs } from "../types.ts";
import type { SandboxConnectOptions } from "../types.ts";

export const CONTAINER_RUNTIME_ENV = "AGENT_SPACE_CONTAINER_RUNTIME";
export const CONTAINER_IMAGE_ENV = "AGENT_SPACE_CONTAINER_IMAGE";
export const CONTAINER_ALLOW_UNPINNED_IMAGE_ENV = "AGENT_SPACE_CONTAINER_ALLOW_UNPINNED_IMAGE";
export const CONTAINER_WORKDIR_ENV = "AGENT_SPACE_CONTAINER_WORKDIR";
export const CONTAINER_MEMORY_BYTES_ENV = "AGENT_SPACE_CONTAINER_MEMORY_BYTES";
export const CONTAINER_CPUS_ENV = "AGENT_SPACE_CONTAINER_CPUS";
export const CONTAINER_PIDS_LIMIT_ENV = "AGENT_SPACE_CONTAINER_PIDS_LIMIT";
export const CONTAINER_TMPFS_BYTES_ENV = "AGENT_SPACE_CONTAINER_TMPFS_BYTES";
export const CONTAINER_NETWORK_MODE_ENV = "AGENT_SPACE_CONTAINER_NETWORK_MODE";
export const CONTAINER_LABEL_PREFIX = "agent-space";

export type ContainerRuntimeName = "auto" | "podman" | "docker";

export interface IsolatedContainerSandboxConfig {
  runtimeName: ContainerRuntimeName;
  runtimeId: string;
  workDir: string;
  containerWorkDir: string;
  image: string;
  timeoutMs: number;
  memoryBytes: number;
  cpus: string;
  pidsLimit: number;
  tmpfsBytes: number;
  networkMode: "none" | "allowlist" | "unrestricted";
  labels: Record<string, string>;
}

export function resolveIsolatedContainerSandboxConfig(options: SandboxConnectOptions): IsolatedContainerSandboxConfig {
  const env = options.env ?? process.env;
  const image = env[CONTAINER_IMAGE_ENV]?.trim();
  if (!image) {
    throw new Error(`Isolated container sandbox requires ${CONTAINER_IMAGE_ENV} to be set to a pinned image reference.`);
  }
  if (!isPinnedImageReference(image) && parseOptionalBoolean(env[CONTAINER_ALLOW_UNPINNED_IMAGE_ENV]) !== true) {
    throw new Error(
      `${CONTAINER_IMAGE_ENV} must include a digest such as image@sha256:... Set ${CONTAINER_ALLOW_UNPINNED_IMAGE_ENV}=true only for local development.`,
    );
  }

  const runtimeName = parseRuntimeName(env[CONTAINER_RUNTIME_ENV]);
  const timeoutMs = resolveSandboxTaskTimeoutMs(env[SANDBOX_TASK_TIMEOUT_ENV] ?? DEFAULT_SANDBOX_TASK_TIMEOUT_MS);
  const workDir = resolve(options.workDir);
  const containerWorkDir = normalizeContainerPath(env[CONTAINER_WORKDIR_ENV] ?? "/workspace");
  const networkMode = parseNetworkMode(env[CONTAINER_NETWORK_MODE_ENV]);

  return {
    runtimeName,
    runtimeId: options.runtimeId,
    workDir,
    containerWorkDir,
    image,
    timeoutMs,
    memoryBytes: readPositiveInteger(env[CONTAINER_MEMORY_BYTES_ENV], CONTAINER_MEMORY_BYTES_ENV) ?? 512 * 1024 * 1024,
    cpus: readPositiveDecimal(env[CONTAINER_CPUS_ENV], CONTAINER_CPUS_ENV) ?? "1",
    pidsLimit: readPositiveInteger(env[CONTAINER_PIDS_LIMIT_ENV], CONTAINER_PIDS_LIMIT_ENV) ?? 128,
    tmpfsBytes: readPositiveInteger(env[CONTAINER_TMPFS_BYTES_ENV], CONTAINER_TMPFS_BYTES_ENV) ?? 64 * 1024 * 1024,
    networkMode,
    labels: {
      [`${CONTAINER_LABEL_PREFIX}.runtime-id`]: options.runtimeId,
      [`${CONTAINER_LABEL_PREFIX}.work-dir`]: workDir,
      [`${CONTAINER_LABEL_PREFIX}.provider`]: "isolated-container",
    },
  };
}

export function isPinnedImageReference(image: string): boolean {
  return /@sha256:[a-f0-9]{64}$/i.test(image.trim());
}

function parseRuntimeName(raw: string | undefined): ContainerRuntimeName {
  const normalized = raw?.trim().toLowerCase() || "auto";
  if (normalized === "auto" || normalized === "podman" || normalized === "docker") {
    return normalized;
  }
  throw new Error(`${CONTAINER_RUNTIME_ENV} must be auto, podman, or docker.`);
}

function parseNetworkMode(raw: string | undefined): "none" | "allowlist" | "unrestricted" {
  const normalized = raw?.trim().toLowerCase() || "none";
  if (normalized === "none" || normalized === "allowlist" || normalized === "unrestricted") {
    return normalized;
  }
  throw new Error(`${CONTAINER_NETWORK_MODE_ENV} must be none, allowlist, or unrestricted.`);
}

function readPositiveInteger(raw: string | undefined, name: string): number | undefined {
  if (!raw) {
    return undefined;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

function readPositiveDecimal(raw: string | undefined, name: string): string | undefined {
  if (!raw) {
    return undefined;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive decimal.`);
  }
  return raw.trim();
}

function parseOptionalBoolean(raw: string | undefined): boolean | undefined {
  if (!raw) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return undefined;
}

function normalizeContainerPath(raw: string): string {
  const normalized = raw.trim().replace(/\\+/g, "/");
  if (!normalized || normalized === "/") {
    throw new Error(`${CONTAINER_WORKDIR_ENV} must not be the container root.`);
  }
  return normalized.startsWith("/") ? normalized.replace(/\/+$/, "") : `/${normalized.replace(/\/+$/, "")}`;
}

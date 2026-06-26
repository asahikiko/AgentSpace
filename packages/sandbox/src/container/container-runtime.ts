import { spawn } from "node:child_process";
import { once } from "node:events";
import type { ExecCommand, ExecResult } from "../types.ts";
import type { IsolatedContainerSandboxConfig } from "./container-config.ts";

export interface ContainerRuntimeStatus {
  available: boolean;
  runtime?: "podman" | "docker";
  rootless?: boolean;
  diagnostic?: string;
}

export interface ContainerInspection {
  id: string;
  state: string;
  image: string;
}

export interface ContainerSandboxSpec {
  name: string;
  config: IsolatedContainerSandboxConfig;
}

export interface ContainerHandle {
  id: string;
  name: string;
  workDir: string;
}

export interface ContainerRuntimeAdapter {
  detect(preferred: "auto" | "podman" | "docker"): Promise<ContainerRuntimeStatus>;
  create(spec: ContainerSandboxSpec): Promise<ContainerHandle>;
  exec(handle: ContainerHandle, command: ExecCommand, timeoutMs: number): Promise<ExecResult>;
  stop(handle: ContainerHandle): Promise<void>;
  destroy(handle: ContainerHandle): Promise<void>;
  inspect(handle: ContainerHandle): Promise<ContainerInspection>;
}

export class CliContainerRuntimeAdapter implements ContainerRuntimeAdapter {
  private runtime: "podman" | "docker" | undefined;

  async detect(preferred: "auto" | "podman" | "docker"): Promise<ContainerRuntimeStatus> {
    const candidates: Array<"podman" | "docker"> = preferred === "auto" ? ["podman", "docker"] : [preferred];
    for (const candidate of candidates) {
      const version = await runProcess(candidate, ["--version"], 5_000);
      if (version.exitCode !== 0) {
        continue;
      }
      const rootless = candidate === "podman" ? await detectPodmanRootless(candidate) : await detectDockerRootless(candidate);
      if (!rootless) {
        return {
          available: false,
          runtime: candidate,
          rootless: false,
          diagnostic: `${candidate} is available but does not appear to be running rootless.`,
        };
      }
      this.runtime = candidate;
      return { available: true, runtime: candidate, rootless: true };
    }

    return {
      available: false,
      diagnostic: preferred === "auto"
        ? "Neither rootless podman nor rootless docker was detected."
        : `${preferred} was not detected as a rootless container runtime.`,
    };
  }

  async create(spec: ContainerSandboxSpec): Promise<ContainerHandle> {
    const runtime = this.requireRuntime();
    const args = buildRunArgs(runtime, spec);
    const result = await runProcess(runtime, args, 30_000);
    if (result.exitCode !== 0) {
      throw new Error(`${runtime} run failed: ${result.stderr || result.stdout}`);
    }
    const id = result.stdout.trim();
    return { id, name: spec.name, workDir: spec.config.containerWorkDir };
  }

  async exec(handle: ContainerHandle, command: ExecCommand, timeoutMs: number): Promise<ExecResult> {
    const runtime = this.requireRuntime();
    const envArgs = Object.entries(command.env ?? {})
      .filter((entry): entry is [string, string] => typeof entry[1] === "string")
      .flatMap(([key, value]) => ["--env", `${key}=${value}`]);
    const args = [
      "exec",
      "--workdir", command.cwd ?? handle.workDir,
      ...envArgs,
      handle.id,
      command.command,
      ...(command.args ?? []),
    ];
    return runProcess(runtime, args, timeoutMs, { ...command, cwd: undefined, env: undefined });
  }

  async stop(handle: ContainerHandle): Promise<void> {
    const runtime = this.requireRuntime();
    await runProcess(runtime, ["stop", "--time", "2", handle.id], 10_000);
  }

  async destroy(handle: ContainerHandle): Promise<void> {
    const runtime = this.requireRuntime();
    await runProcess(runtime, ["rm", "--force", handle.id], 10_000);
  }

  async inspect(handle: ContainerHandle): Promise<ContainerInspection> {
    const runtime = this.requireRuntime();
    const result = await runProcess(runtime, ["inspect", "--format", "{{json .}}", handle.id], 10_000);
    if (result.exitCode !== 0) {
      throw new Error(`${runtime} inspect failed: ${result.stderr || result.stdout}`);
    }
    const parsed = JSON.parse(result.stdout) as { Id?: string; State?: { Status?: string }; ImageName?: string; Config?: { Image?: string } };
    return {
      id: parsed.Id ?? handle.id,
      state: parsed.State?.Status ?? "unknown",
      image: parsed.ImageName ?? parsed.Config?.Image ?? "unknown",
    };
  }

  private requireRuntime(): "podman" | "docker" {
    if (!this.runtime) {
      throw new Error("Container runtime has not been detected.");
    }
    return this.runtime;
  }
}

function buildRunArgs(runtime: "podman" | "docker", spec: ContainerSandboxSpec): string[] {
  const { config } = spec;
  const networkArgs = config.networkMode === "unrestricted" ? ["--network", "bridge"] : ["--network", "none"];
  const labelArgs = Object.entries(config.labels).flatMap(([key, value]) => ["--label", `${key}=${value}`]);
  const securityArgs = [
    "--read-only",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--pids-limit", String(config.pidsLimit),
    "--memory", String(config.memoryBytes),
    "--cpus", config.cpus,
    "--tmpfs", `/tmp:rw,noexec,nosuid,nodev,size=${config.tmpfsBytes}`,
  ];
  const userArgs = runtime === "docker" ? ["--user", "65532:65532"] : ["--user", "65532:65532"];

  return [
    "run",
    "--detach",
    "--name", spec.name,
    ...labelArgs,
    ...networkArgs,
    ...securityArgs,
    ...userArgs,
    "--workdir", config.containerWorkDir,
    "--mount", `type=bind,src=${config.workDir},dst=${config.containerWorkDir},rw`,
    config.image,
    "sleep",
    "infinity",
  ];
}

async function detectPodmanRootless(runtime: string): Promise<boolean> {
  const result = await runProcess(runtime, ["info", "--format", "{{.Host.Security.Rootless}}"], 5_000);
  return result.stdout.trim() === "true";
}

async function detectDockerRootless(runtime: string): Promise<boolean> {
  const result = await runProcess(runtime, ["info", "--format", "{{json .SecurityOptions}}"], 5_000);
  return /rootless/i.test(result.stdout);
}

async function runProcess(command: string, args: string[], timeoutMs: number, execCommand?: ExecCommand): Promise<ExecResult> {
  const startedAt = Date.now();
  const child = spawn(command, args, {
    env: execCommand?.env,
    cwd: execCommand?.cwd,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    child.kill("SIGTERM");
  }, timeoutMs);

  child.stdout.on("data", (chunk) => {
    const value = String(chunk);
    stdout += value;
    execCommand?.onStdout?.(value);
  });
  child.stderr.on("data", (chunk) => {
    const value = String(chunk);
    stderr += value;
    execCommand?.onStderr?.(value);
  });
  child.stdin.end(execCommand?.input ?? "");

  try {
    const [exitCode, signal] = await once(child, "close") as [number | null, NodeJS.Signals | null];
    return {
      stdout,
      stderr,
      exitCode,
      signal: signal ?? undefined,
      durationMs: Date.now() - startedAt,
      timedOut,
      terminationReason: timedOut ? "timeout" : exitCode === 0 ? "completed" : "unknown",
    };
  } finally {
    clearTimeout(timeout);
  }
}

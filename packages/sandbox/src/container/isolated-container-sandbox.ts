import { randomUUID } from "node:crypto";
import { relative } from "node:path";
import type { Sandbox } from "../interface.ts";
import type { ExecCommand, ExecResult, FileEntry, SandboxConnectOptions, SandboxStatus } from "../types.ts";
import { LocalSandbox } from "../local/local-sandbox.ts";
import { resolveIsolatedContainerSandboxConfig, type IsolatedContainerSandboxConfig } from "./container-config.ts";
import { CliContainerRuntimeAdapter, type ContainerHandle, type ContainerRuntimeAdapter } from "./container-runtime.ts";

export class IsolatedContainerSandbox implements Sandbox {
  readonly id: string;

  private readonly config: IsolatedContainerSandboxConfig;
  private readonly adapter: ContainerRuntimeAdapter;
  private readonly localFiles: LocalSandbox;
  private readonly handle: ContainerHandle;
  private statusValue: SandboxStatus = "active";
  private stopped = false;
  private destroyed = false;

  private constructor(
    config: IsolatedContainerSandboxConfig,
    adapter: ContainerRuntimeAdapter,
    handle: ContainerHandle,
    localFiles: LocalSandbox,
  ) {
    this.config = config;
    this.adapter = adapter;
    this.handle = handle;
    this.localFiles = localFiles;
    this.id = handle.id;
  }

  static async connect(options: SandboxConnectOptions): Promise<IsolatedContainerSandbox> {
    const config = resolveIsolatedContainerSandboxConfig(options);
    const adapter = isContainerRuntimeAdapter(options.containerRuntimeAdapter)
      ? options.containerRuntimeAdapter
      : new CliContainerRuntimeAdapter();
    const status = await adapter.detect(config.runtimeName);
    if (!status.available || !status.rootless) {
      throw new Error(status.diagnostic ?? "Rootless container runtime is not available.");
    }

    const name = `agentspace-${config.runtimeId}-${randomUUID()}`.toLowerCase().replace(/[^a-z0-9_.-]/g, "-");
    const handle = await adapter.create({ name, config });
    return new IsolatedContainerSandbox(
      config,
      adapter,
      handle,
      new LocalSandbox(config.workDir, config.runtimeId, options.policy),
    );
  }

  get status(): SandboxStatus {
    return this.statusValue;
  }

  async readFile(path: string): Promise<string> {
    return this.localFiles.readFile(path);
  }

  async writeFile(path: string, contents: string): Promise<void> {
    await this.localFiles.writeFile(path, contents);
  }

  async readDir(path: string): Promise<FileEntry[]> {
    return this.localFiles.readDir(path);
  }

  async exists(path: string): Promise<boolean> {
    return this.localFiles.exists(path);
  }

  async exec(command: ExecCommand): Promise<ExecResult> {
    if (this.destroyed) {
      throw new Error("Sandbox has been destroyed.");
    }
    const containerCommand: ExecCommand = {
      ...command,
      cwd: this.resolveContainerCwd(command.cwd),
    };
    return this.adapter.exec(this.handle, containerCommand, command.timeoutMs ?? this.config.timeoutMs);
  }

  async snapshot(): Promise<string> {
    return this.localFiles.snapshot();
  }

  async stop(): Promise<void> {
    if (this.stopped || this.destroyed) {
      return;
    }
    this.stopped = true;
    this.statusValue = "stopped";
    await this.adapter.stop(this.handle);
  }

  async destroy(): Promise<void> {
    if (this.destroyed) {
      return;
    }
    try {
      await this.adapter.destroy(this.handle);
    } finally {
      this.destroyed = true;
      this.statusValue = "stopped";
      await this.localFiles.destroy();
    }
  }

  private resolveContainerCwd(cwd: string | undefined): string {
    if (!cwd || cwd === ".") {
      return this.config.containerWorkDir;
    }
    if (cwd.startsWith("/")) {
      throw new Error(`Absolute sandbox cwd is not allowed: ${cwd}`);
    }
    const relativePath = relative(".", cwd).replace(/\\/g, "/");
    if (relativePath.startsWith("..")) {
      throw new Error(`Path "${cwd}" escapes sandbox root.`);
    }
    return `${this.config.containerWorkDir}/${relativePath}`;
  }
}

function isContainerRuntimeAdapter(value: unknown): value is ContainerRuntimeAdapter {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return typeof candidate.detect === "function"
    && typeof candidate.create === "function"
    && typeof candidate.exec === "function"
    && typeof candidate.stop === "function"
    && typeof candidate.destroy === "function"
    && typeof candidate.inspect === "function";
}

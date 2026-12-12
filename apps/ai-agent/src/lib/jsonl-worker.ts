import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";

export function resolveScriptPath(baseDir: string, scriptName: string): string {
  const cands = [
    path.resolve(baseDir, "../scripts", scriptName),
    path.resolve(baseDir, "../../scripts", scriptName),
  ];
  return cands.find((p) => existsSync(p)) ?? cands[0]!;
}

export class ConcurrencyLimiter {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(private readonly limit: number) {}
  public async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

export class JsonlSubprocessClient<TRes extends { id?: string }> {
  private child: ChildProcessWithoutNullStreams | null = null;
  private serial = new ConcurrencyLimiter(1);
  private pending = new Map<
    string,
    {
      resolve: (res: TRes) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private disabledUntil = 0;

  constructor(
    private readonly opts: {
      label: string;
      scriptPath: string;
      pythonBinEnvVars: string[];
      isDisabled?: () => boolean;
      shouldKillOnTimeout?: (payload: Record<string, unknown>) => boolean;
    },
  ) {}

  private ensureStarted(): boolean {
    if (this.opts.isDisabled?.() || Date.now() < this.disabledUntil) return false;
    if (this.child && !this.child.killed && this.child.exitCode === null) return true;
    const pythonBin =
      this.opts.pythonBinEnvVars.map((k) => process.env[k]).find(Boolean) || "python3";
    try {
      const child = spawn(pythonBin, [this.opts.scriptPath], {
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, PYTHONUNBUFFERED: "1" },
      });
      this.child = child;
      child.stdin.on("error", () => {});
      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on("line", (line) => {
        if (!line.trim()) return;
        try {
          const parsed = JSON.parse(line) as TRes;
          const entry = parsed.id ? this.pending.get(parsed.id) : undefined;
          if (!entry) return;
          clearTimeout(entry.timer);
          this.pending.delete(parsed.id!);
          entry.resolve(parsed);
        } catch {}
      });
      child.stderr.on("data", (d) => {
        const msg = d.toString().trim();
        if (msg) console.warn(`[plushkin:${this.opts.label}]`, msg.slice(0, 280));
      });
      const handleClose = (reason: string) => {
        rl.close();
        if (this.child === child) {
          this.child = null;
          for (const [id, entry] of this.pending) {
            clearTimeout(entry.timer);
            this.pending.delete(id);
            entry.reject(new Error(reason));
          }
        }
      };
      child.on("error", (err) => {
        this.disabledUntil = Date.now() + 30_000;
        handleClose(err.message);
      });
      child.on("exit", (code, sig) =>
        handleClose(`${this.opts.label} exited code=${code ?? "null"} sig=${sig ?? "none"}`),
      );
      return true;
    } catch {
      this.disabledUntil = Date.now() + 30_000;
      return false;
    }
  }

  public request(payload: Record<string, unknown>, timeoutMs: number): Promise<TRes> {
    return this.serial.run(
      () =>
        new Promise<TRes>((resolve, reject) => {
          if (!this.ensureStarted() || !this.child?.stdin.writable)
            return reject(new Error(`${this.opts.label} unavailable`));
          const id = randomBytes(6).toString("hex");
          const timer = setTimeout(() => {
            this.pending.delete(id);
            console.warn(`[plushkin:${this.opts.label}] timed out after ${timeoutMs}ms`);
            if (this.opts.shouldKillOnTimeout?.(payload) ?? true) {
              try {
                this.child?.kill("SIGKILL");
              } catch {}
            }
            reject(new Error(`${this.opts.label} timeout (${timeoutMs}ms)`));
          }, timeoutMs);
          timer.unref?.();
          this.pending.set(id, { resolve, reject, timer });
          try {
            this.child.stdin.write(`${JSON.stringify({ id, ...payload })}\n`);
          } catch (err) {
            clearTimeout(timer);
            this.pending.delete(id);
            reject(err instanceof Error ? err : new Error("Write failed"));
          }
        }),
    );
  }
}

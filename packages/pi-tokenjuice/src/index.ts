import { spawn } from "node:child_process";

// ── Types ───────────────────────────────────────────────────────────────────────

/**
 * Configuration options for the tokenjuice pi extension.
 *
 * Place in <code>~/.pi/agent/settings.json</code> under the
 * <code>"tokenjuice"</code> key, or pass programmatically.
 */
export type TokenjuiceConfig = {
  /**
   * Tool names whose output should be compacted.
   * Defaults to <code>["bash"]</code>.
   */
  tools?: string[];

  /**
   * Minimum characters saved for compaction to be applied.
   * Below this threshold the original output is returned as-is.
   */
  minSavedChars?: number;

  /**
   * Minimum characters saved for generic/fallback reducer results.
   * Generic reducers have weaker heuristics, so we require more savings.
   */
  genericMinSavedChars?: number;

  /**
   * Maximum ratio (reduced/raw) for generic fallback compaction.
   * If the ratio is above this value, the output is not compacted.
   */
  genericMaxRatio?: number;

  /**
   * Timeout in milliseconds for the tokenjuice CLI call.
   * Defaults to 5000 (5 seconds).
   */
  timeout?: number;

  /**
   * Whether to show the tokenjuice hint at the end of compacted output.
   * Defaults to true.
   */
  showHint?: boolean;

  /**
   * Whether to show a notification on session start.
   * Defaults to true.
   */
  showStartupNotification?: boolean;

  /**
   * Path to the tokenjuice binary. Defaults to "tokenjuice" (looked up on PATH).
   */
  binaryPath?: string;
};

type ContentBlock = {
  type: "text";
  text: string;
};

type ToolResultEvent = {
  toolName: string;
  toolCallId: string;
  input: Record<string, unknown>;
  content: ContentBlock[];
  details: unknown;
  isError: boolean;
};

type ToolCallEvent = {
  toolName: string;
  toolCallId: string;
  input: Record<string, unknown>;
};

type ExtensionContext = {
  ui: {
    notify: (message: string, level: string) => void;
  };
  cwd: string;
};

type ExtensionAPI = {
  on(
    event: "session_start",
    handler: (
      event: Record<string, unknown>,
      ctx: ExtensionContext,
    ) => Promise<void>,
  ): void;
  on(
    event: "tool_call",
    handler: (
      event: ToolCallEvent,
      ctx: ExtensionContext,
    ) => Promise<{ block: true; reason: string } | void>,
  ): void;
  on(
    event: "tool_result",
    handler: (
      event: ToolResultEvent,
      ctx: ExtensionContext,
    ) => Promise<
      | { content: ContentBlock[]; details: unknown; isError: boolean }
      | void
    >,
  ): void;
};

// ── Constants ───────────────────────────────────────────────────────────────────

const DEFAULT_TOOLS = ["bash"];
const DEFAULT_MIN_SAVED_CHARS = 8;
const DEFAULT_GENERIC_MIN_SAVED_CHARS = 120;
const DEFAULT_GENERIC_MAX_RATIO = 0.75;
const DEFAULT_TIMEOUT = 5000;
const MAX_BUFFER = 16 * 1024 * 1024; // 16 MB

// ── Helpers ─────────────────────────────────────────────────────────────────────

function extractText(content: ContentBlock[]): string {
  return content
    .filter((c): c is ContentBlock => c.type === "text")
    .map((c) => c.text)
    .join("\n");
}

function commandRequestsRawBypass(command: string): boolean {
  if (!command) return false;
  // Match tokenjuice wrap --raw or --full anywhere in the command
  return (
    /\btokenjuice\s+wrap\b/.test(command) &&
    (/\b--raw\b/.test(command) || /\b--full\b/.test(command))
  );
}

async function isTokenjuiceAvailable(binaryPath: string): Promise<string | null> {
  try {
    const result = await runCommand(binaryPath, ["--version"], "", 3000);
    return result.stdout.trim();
  } catch {
    return null;
  }
}

async function runCommand(
  command: string,
  args: string[],
  stdin: string,
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      timeout: timeoutMs,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

    child.on("close", (code) => {
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const stderr = Buffer.concat(stderrChunks).toString("utf8");
      resolve({ stdout, stderr, exitCode: code ?? 1 });
    });

    child.on("error", reject);

    if (stdin) {
      child.stdin.write(stdin);
      child.stdin.end();
    } else {
      child.stdin.end();
    }
  });
}

async function reduceJson(
  binaryPath: string,
  payload: {
    toolName: string;
    command: string;
    combinedText: string;
  },
  timeout: number,
): Promise<{
  inlineText: string;
  stats: { rawChars: number; reducedChars: number; ratio: number };
  classification: { matchedReducer?: string };
} | null> {
  const input = JSON.stringify({
    input: {
      toolName: "exec",
      command: payload.command,
      combinedText: payload.combinedText,
      exitCode: 0,
    },
  });

  try {
    const { stdout, exitCode } = await runCommand(
      binaryPath,
      ["reduce-json"],
      input,
      timeout,
    );

    if (exitCode !== 0 || !stdout?.trim()) return null;
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

function buildHint(rawChars: number, reducedChars: number): string {
  return `\n\n[tokenjuice: ${rawChars.toLocaleString()} → ${reducedChars.toLocaleString()} chars | use --raw to see full output]`;
}

// ── Extension ───────────────────────────────────────────────────────────────────

/**
 * Create a pi extension that compacts tool output using tokenjuice.
 *
 * @param config - Optional configuration overrides.
 * @returns A pi extension function.
 *
 * @example
 * ```typescript
 * // ~/.pi/agent/extensions/tokenjuice.ts
 * import { createTokenjuiceExtension } from "pi-tokenjuice";
 * export default createTokenjuiceExtension();
 * ```
 *
 * @example
 * ```typescript
 * // With custom config
 * import { createTokenjuiceExtension } from "pi-tokenjuice";
 * export default createTokenjuiceExtension({
 *   tools: ["bash", "run"],
 *   minSavedChars: 50,
 * });
 * ```
 */
export function createTokenjuiceExtension(config: TokenjuiceConfig = {}) {
  const tools = new Set(config.tools ?? DEFAULT_TOOLS);
  const minSavedChars = config.minSavedChars ?? DEFAULT_MIN_SAVED_CHARS;
  const genericMinSavedChars =
    config.genericMinSavedChars ?? DEFAULT_GENERIC_MIN_SAVED_CHARS;
  const genericMaxRatio = config.genericMaxRatio ?? DEFAULT_GENERIC_MAX_RATIO;
  const timeout = config.timeout ?? DEFAULT_TIMEOUT;
  const showHint = config.showHint ?? true;
  const showStartupNotification =
    config.showStartupNotification ?? true;
  const binaryPath = config.binaryPath ?? "tokenjuice";

  // Track tool call IDs that should skip compaction
  const skipCompaction = new Set<string>();

  return function tokenjuiceExtension(pi: ExtensionAPI): void {
    // ── Session start: validate tokenjuice ──────────────────────────────────────

    pi.on("session_start", async (_event, ctx) => {
      if (!showStartupNotification) return;

      const version = await isTokenjuiceAvailable(binaryPath);
      if (version) {
        ctx.ui.notify(`tokenjuice ${version} loaded`, "info");
      } else {
        ctx.ui.notify(
          "tokenjuice not found — install with: npm i -g tokenjuice",
          "error",
        );
      }
    });

    // ── tool_call: detect --raw/--full bypass ───────────────────────────────────

    pi.on("tool_call", async (event, _ctx) => {
      if (!tools.has(event.toolName)) return;

      const command = (event.input as { command?: string }).command ?? "";
      if (commandRequestsRawBypass(command)) {
        skipCompaction.add(event.toolCallId);
      }
    });

    // ── tool_result: compact output ─────────────────────────────────────────────

    pi.on("tool_result", async (event, _ctx) => {
      // Only intercept configured tools
      if (!tools.has(event.toolName)) return;

      // Skip if explicitly bypassed
      if (skipCompaction.has(event.toolCallId)) {
        skipCompaction.delete(event.toolCallId);
        return;
      }

      // Extract text from content blocks
      const text = extractText(event.content);
      if (!text.trim()) return;

      const command =
        (event.input as { command?: string }).command ?? "";

      // Run through tokenjuice reduce-json
      const result = await reduceJson(
        binaryPath,
        { toolName: event.toolName, command, combinedText: text },
        timeout,
      );

      if (!result) return;

      const compacted = result.inlineText?.trim();
      if (!compacted) return;

      const rawChars = result.stats?.rawChars ?? 0;
      const reducedChars = result.stats?.reducedChars ?? 0;
      const savedChars = rawChars - reducedChars;

      // Skip if savings are negligible
      if (savedChars < minSavedChars) return;

      // Skip if compacted text is not actually shorter
      if (reducedChars >= rawChars) return;

      // Apply stricter thresholds for generic/fallback reducer
      const matchedReducer = result.classification?.matchedReducer;
      if (matchedReducer === "generic/fallback") {
        const ratio = result.stats?.ratio ?? 1;
        if (savedChars < genericMinSavedChars || ratio > genericMaxRatio) {
          return;
        }
      }

      // Build output with optional hint
      const hint = showHint ? buildHint(rawChars, reducedChars) : "";

      return {
        content: [{ type: "text" as const, text: compacted + hint }],
        details: event.details,
        isError: event.isError,
      };
    });
  };
}

// ── Default export ──────────────────────────────────────────────────────────────

/**
 * Default pi extension entry point.
 *
 * Uses the default configuration: compacts `bash` tool output only.
 *
 * Place in <code>~/.pi/agent/extensions/tokenjuice.ts</code>:
 *
 * ```typescript
 * export { default } from "pi-tokenjuice";
 * ```
 *
 * Or load directly via pi package:
 *
 * ```bash
 * pi install npm:pi-tokenjuice
 * ```
 */
const defaultExtension = createTokenjuiceExtension();
export default defaultExtension;

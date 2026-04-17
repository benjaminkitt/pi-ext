# pi-tokenjuice 🧃

[Tokenjuice](https://github.com/vincentkoc/tokenjuice) output compaction for the [pi coding agent](https://github.com/badlogic/pi-mono).

Compacts noisy tool output (from `git status`, `pnpm test`, `docker build`, etc.) so your LLM gets a smaller, more useful payload instead of a wall of terminal junk. Works as a pi extension using tokenjuice's `reduce-json` CLI under the hood.

## Install

**As a pi package (recommended):**

```bash
pi install npm:pi-tokenjuice
```

**Or install globally and reference:**

```bash
npm install -g pi-tokenjuice
# Then in ~/.pi/agent/extensions/tokenjuice.ts:
export { default } from "pi-tokenjuice";
```

**Prerequisite:** tokenjuice must be installed and on PATH:

```bash
npm install -g tokenjuice
# or
brew tap vincentkoc/tap
brew install tokenjuice
```

## How It Works

1. The pi agent calls a tool (e.g., `bash`)
2. The extension intercepts the `tool_result` event
3. Output is piped through `tokenjuice reduce-json`
4. If compaction saves significant characters, the compacted output replaces the original
5. If not, the original output passes through untouched

## Configuration

Add to `~/.pi/agent/settings.json` or pass programmatically:

```json
{
  "tokenjuice": {
    "tools": ["bash"],
    "minSavedChars": 8,
    "genericMinSavedChars": 120,
    "genericMaxRatio": 0.75,
    "timeout": 5000,
    "showHint": true,
    "showStartupNotification": true,
    "binaryPath": "tokenjuice"
  }
}
```

### Options

| Option | Default | Description |
|--------|---------|-------------|
| `tools` | `["bash"]` | Tool names to intercept and compact |
| `minSavedChars` | `8` | Minimum chars saved for compaction to apply |
| `genericMinSavedChars` | `120` | Minimum chars saved for generic/fallback reducers |
| `genericMaxRatio` | `0.75` | Max reduced/raw ratio for generic fallback compaction |
| `timeout` | `5000` | Timeout in ms for tokenjuice CLI calls |
| `showHint` | `true` | Append a savings hint to compacted output |
| `showStartupNotification` | `true` | Show notification when session starts |
| `binaryPath` | `"tokenjuice"` | Path to the tokenjuice binary |

### Custom Tool Interception

To compact output from additional tools:

```json
{
  "tokenjuice": {
    "tools": ["bash", "run", "build"]
  }
}
```

Or in a custom extension file:

```typescript
import { createTokenjuiceExtension } from "pi-tokenjuice";

export default createTokenjuiceExtension({
  tools: ["bash", "run"],
  minSavedChars: 50,
  showHint: false,
});
```

## Bypass

When compaction hides important detail, use the standard tokenjuice escape hatch:

```bash
tokenjuice wrap --raw -- pnpm test
tokenjuice wrap --full -- git status
```

The extension detects `--raw` / `--full` flags in bash commands and skips compaction automatically.

## Architecture

```mermaid
graph LR
    A[pi agent calls tool] --> B[tool_result event]
    B --> C{Tool in config?}
    C -->|No| D[Pass through]
    C -->|Yes| E{--raw/--full?}
    E -->|Yes| D
    E -->|No| F[tokenjuice reduce-json]
    F --> G{Significant savings?}
    G -->|No| D
    G -->|Yes| H[Return compacted output]
```

## License

MIT

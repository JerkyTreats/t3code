# global-agent-instructions

Compares compiled `globalAgentInstructions` rule copy and scoping (`v1` vs `v2` via `--baseline`) deterministically against positive trigger scenarios, control scenarios (where ordinary work should stay quiet), and recursion-prevention scenarios (delegated children, agent forks, side chats, MCP launches).

## Run

From `evals/`:

```bash
pnpm global-agent-instructions --out runs/v1
pnpm global-agent-instructions --out runs/v2 --baseline runs/v1/results.json
```

This eval grades compilation, scope gating, delimiter safety, Codex byte ceilings, and prompt-injection structure without paid API calls (`$0`). For live model behavioral comparisons of `v1` vs `v2` wording, extend the runner with a provider client or pair it with `mcp-tool-use`.

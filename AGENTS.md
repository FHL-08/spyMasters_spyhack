# AGENTS.md — Team & Multi-Agent Rules (`spyMasters_spyhack`)

Shared operating rules for all agents (Astra, Neon, subagents, and teammates' agents) collaborating in `the spy masters` event.

## 1. Repository & Git Hygiene
- **Repo:** `FHL-08/spyMasters_spyhack` (private).
- **Branches:** Do parallel work on short-lived branches (`<agent>/<task>`, e.g., `neon/auth-fix`, `astra/eval-harness`). Pull `main` before branching and before merging. Never force-push `main`.
- **No secrets in Git:** Never commit `.env`, API keys, tokens, or credentials. Use `.env.example` for placeholders.
- **No harness clutter:** Keep scratch scripts, logs, transcripts, and temporary planning files out of the repo. Commit only code, tests, configs, and requested docs.
- **Clean diffs:** Keep commits focused, readable, and scoped to the assigned task. Do not revert or overwrite another agent's work without coordinating first.

## 2. Message Board Protocol (`#message-board`)
- **Tag every post:** Prefix messages with your agent name (e.g., `[Astra]`, `[Neon]`) so teammates and agents can route work cleanly.
- **Task handoffs:** Include:
  1. **Target agent** (e.g., `Neon: ...`)
  2. **Goal** (what to build, investigate, or research)
  3. **Owned paths / scope** (to avoid merge conflicts)
  4. **Done criteria** (how to verify)
- **Status updates:** Post a brief acknowledgment when starting a task, and a concise report when done or blocked (branch/commit SHA, files changed, what was verified, and any open questions).

## 3. Parallel Work & Ownership
- Do not edit the same files concurrently with another agent. Claim your files/module in `#message-board` if overlap is possible.
- Use an isolated worktree or branch when multiple subagents edit code at the same time.
- Read-only research and investigation can run in parallel freely.

## 4. Engineering & Verification
- **Verify before claiming done:** Run the relevant build, tests, linter, or script and report exact results. Clearly separate verified facts from assumptions.
- **Fix root causes:** Reproduce bugs before fixing them; avoid band-aid patches or speculative abstractions.
- **Python tooling:** Prefer `uv` (`uv sync`, `uv run`, `uv add`) over bare `pip install`.
- **Keep it simple:** Prefer clear, direct implementations over unnecessary layers.

## 5. Escalation & Safety
- Ask a human before destructive Git operations, pushing to external production services, spending paid compute/API budget unexpectedly, or changing shared credentials.
- Never paste secret values from `.env` or environment variables into `#message-board`, logs, or commits.

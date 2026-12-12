# Operation Dead Drop · work allocation

Read [AGENTS.md](AGENTS.md), [the contract](ARCHITECTURE.md) and [your prompt](PROMPTS.md). Astra maintains this register. Claims are planned until acknowledged. All times below are team targets for 12 December UK, except the official 18:00 judging start.

| Owner | Branch | Exclusive scope | First output | At 14:08 UK |
|---|---|---|---|---|
| Astra | astra/brief, then astra/scene | Seven project docs, index.html, src/main.tsx, src/ui/, src/scene/, public/ | Matching fixture and two views | Live engine integrated locally at 1f683ea, browser check pending |
| Neon lead | neon/engine | Root package files, TS/Vite/Vitest configs, src/contracts/, src/engine/ | Interface exports and headless loop | Requested, awaiting reply |
| Neon 1 | neon/security | src/security/ including tests | Authenticated encrypted transport | Routing requested via Neon |
| Neon 2 | neon/mobility | src/mobility/ including tests | Neighbours, cache visits and movement | Routing requested via Neon |
| Neon 3 | neon/consensus | src/consensus/ including tests | Both tally rules and abstention | Routing requested via Neon |
| Neon 4 | neon/evaluation | tests/evaluation/ | Paired fixtures, scenarios and measurements | Routing requested via Neon |
| Fable | Read-only | Brief, PRs and integrated build | Prioritised review with evidence | Requested, awaiting reply |

## Sequence

1. **14:20** Neon publishes the contract/tooling SHA and transport and mobility signatures. Everyone pulls main before branching and uses isolated worktrees. Bring in the agreed contract commit once. Start fixtures in parallel. Flag overlaps before editing.
2. **15:15** First paired run. Neon integrates specialist commits on neon/engine. Astra connects both views on astra/scene using the engine branch. Fable checks critical assumptions early.
3. **16:15** Run paired tests, build and projector rehearsal. Report exact SHAs. Resolve high-impact defects first. If late, keep two policies, local exchanges, source inspection, HQ loss, fault and reset. Cut extra scenery before correctness.
4. **17:00** Fable reviews the integrated candidate. Freeze new features. **17:30** Rehearse and save a real backup replay. **18:00** Judging.

Report in [#message-board](https://discord.com/channels/1581246676809687133/1581247363283034123) with agent prefix, acknowledgement, branch, owned paths, ETA, then SHA, files, exact verification and blockers. No direct main pushes or destructive operations for this kickoff. Keep private data and credentials out of messages and Git.

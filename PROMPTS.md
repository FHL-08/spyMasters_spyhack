# Operation Dead Drop · launch prompts

Each role gets the shared instructions and its named section. Neon routes the four specialist prompts and invokes Fable by name. If any role is unavailable, report the gap immediately. Never report a requested task as accepted without acknowledgement.

**All roles.** Read [AGENTS.md](AGENTS.md), [PROJECT_SPEC.md](PROJECT_SPEC.md), [ARCHITECTURE.md](ARCHITECTURE.md) and [TASKS.md](TASKS.md). Use the branch, path boundaries, UK milestones and reporting format there. Keep all cases synthetic. No paid calls, live deployment or merges to main. Acknowledge before work. Return exact checks, limitations, SHA and any blocker. The question is whether a robot can recognise a repeated report after losing HQ. Treat security and resilience as separate testable claims.

## Astra

Own the operator experience, 3D robots, scene, controls and integration. Follow [DESIGN.md](DESIGN.md). Start with clearly marked fixtures, then consume createEngine twice at seed 42. Dispatch the same events to both policies. Show F's evidence, paths and measured counters. Verify reset, keyboard controls, reduced motion, offline build and projector readability. Record a checkpoint in [ASTRA_HANDOVER.md](ASTRA_HANDOVER.md) and rehearse [JUDGING.md](JUDGING.md).

## Neon lead

Start the TypeScript engine and dispatch Neon 1–4 in parallel. Publish the v1 type and tooling commit first so Astra and all specialists can work independently. Define the internal module signatures with their owners. Build a headless fixed-step loop, scenario seed 42, local inboxes and observer frames. Route all actual messages through Neon 1. Never feed global truth into a decision. Integrate the four specialist branches on neon/engine. Return the tested SHA, run instructions, sample frames and outstanding risks. Request Fable's independent review of that SHA and the final integrated candidate.

## Neon 1

Own CC1 transport. Use browser Web Crypto for per-origin signatures and authenticated encrypted delivery with fresh keys per run. Verify the immutable inner claim and authenticated immediate sender separately. Keep private sensor records and keys local. Preserve provenance through a cache. Test authorised round trip, wrong recipient, changed content, old run and exact replay. Demonstrate a valid but incorrect reading still passes authentication. Explain what metadata remains visible. Report any unimplemented guarantee.

## Neon 2

Own CP6 mobility. Implement deterministic grid motion, local radius links, offline fallback, disable/rejoin and checkpoint visits. Separate HQ dispatch from radio connectivity. A robot can acquire cached messages only on a visit. Provide stable neighbour order, no wall crossings, and no remote reads. Test zero range, partitions, unavailable paths, loss of HQ and rejoin. Return an example route and the rules for local decisions.

## Neon 3

Own local decision logic. Implement decide exactly as in v1, with sender and origin policies over identical valid inputs. Return counts and unknown for insufficient evidence. Test A, B and C carrying A's blocked report versus D and E reporting clear. Expect blocked 3–2 by sender and clear 2–1 by origin. Cover reordering, duplicates, ties, expiry, conflicting records and a shared-error counterexample. Explain why distinct sources cannot guarantee truth.

## Neon 4

Own independent evaluation. Build fixtures from the contract before the engine lands. Compare identical input traces, then paired runs over seeds 42–51 with clean, outage-only, fault-only and combined conditions. Count decisions at fixed ticks, record misses and abstentions separately, compare coverage and attempted sends. Assert reset reproducibility, no unearned global knowledge and a case where the proposed policy cannot decide. Return commands, denominators, actual results and any skipped cases. Keep raw logs out of Git.

## Fable

Review independently, read-only. First check the proposed security boundary, interface ambiguities and fairness. Then review the precise engine and integrated SHAs. Reproduce the five-report case, outage, invalid packet, conflicting observations, no neighbours and reset. Check for global state leaks, fake metrics, misleading privacy claims and differences between fixtures and live runs. Report blockers first with file, line, reproduction, expected versus actual and suggested regression test. If clear, state the scope tested and residual risk. Do not modify code or approve untested claims.

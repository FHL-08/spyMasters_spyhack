# Paired Evaluation Results

Frozen paired-suite measurements for Operation Dead Drop against `neon/engine` at commit `6fd2840` (`6fd2840ca1fa196f769915e00b4260cd4a6efea9`).

## Reproduction

```bash
npm run typecheck && npm test -- --run
```

## Summary Table

Seeds `42` through `51` (10 seeds per condition), 36 ticks per run, 9 fixed decision ticks per run (`2, 6, 10, 14, 18, 22, 26, 30, 34`, denominator `90` per condition and policy).

| Condition | Policy | Wrong | Unresolved | Visited | Sent | Rejected | Diverged |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `clean` | `sender` | 0/90 | 39/90 | 291 | 916 | 0 | 0/10 |
| `clean` | `origin` | 0/90 | 39/90 | 291 | 916 | 0 | 0/10 |
| `outage-only` | `sender` | 0/90 | 20/90 | 465 | 1970 | 0 | 0/10 |
| `outage-only` | `origin` | 0/90 | 20/90 | 465 | 1970 | 0 | 0/10 |
| `fault-only` | `sender` | 10/90 | 39/90 | 294 | 922 | 0 | 3/10 |
| `fault-only` | `origin` | 0/90 | 46/90 | 291 | 916 | 0 | 3/10 |
| `combined` | `sender` | 10/90 | 20/90 | 462 | 1919 | 0 | 3/10 |
| `combined` | `origin` | 0/90 | 27/90 | 465 | 1970 | 0 | 3/10 |
| `tamper` | `sender` | 10/90 | 20/90 | 462 | 1919 | 10 | 3/10 |
| `tamper` | `origin` | 0/90 | 27/90 | 465 | 1970 | 10 | 3/10 |

## Factual Notes

- **Schedules:**
  - `clean`: HQ online from tick 1, no sensor fault, default radio range.
  - `outage-only`: HQ online at tick 1, HQ offline at tick 4.
  - `fault-only`: HQ online and sensor fault on robot `A` from tick 1.
  - `combined`: HQ online and sensor fault on robot `A` from tick 1, HQ offline at tick 4, radio range set to `3` at tick 6, `0` at tick 12, and `3` at tick 16.
  - `tamper`: HQ online, sensor fault on robot `A`, and one-shot ciphertext tamper on robot `A` at tick 1, HQ offline at tick 4.
- **Suite invariants:** All 50 paired runs (100 engine runs, 3700 frames checked) passed the causal knowledge and frame invariant checks with 0 violations. Reset reproducibility passed on seed `42` (`combined`, 37 frames per policy). Across the suite, `origin` recorded 3846 active-robot abstention ticks (`decision.value === 'unknown'`).
- **Policy comparison:** Under `clean` and `outage-only`, `sender` and `origin` produced identical metrics and `0/10` diverged paths. Under `fault-only`, `combined`, and `tamper`, `sender` was wrong at 1 of 9 scheduled checks per seed (`10/90`, always at decision tick 2 immediately after relays arrive), while `origin` was wrong at `0/90` and abstained 7 more times (`46/90` vs `39/90` in `fault-only`; `27/90` vs `20/90` in `combined` and `tamper`). The `3/10` diverged runs (seeds `42`, `47`, `49`) show `F` turning away north for 2 ticks under `sender` before later evidence corrects it, while `origin` proceeds straight through `[6,5]`.
- **Tamper handling:** In `tamper`, `{ type: 'tamper', id: 'A' }` injects an altered copy alongside real traffic (it does not model the attacker suppressing the original). The altered copy fails ECDSA sender-signature verification (`tampered_envelope`), producing `10` rejections across the 10 seeds (1 per seed) for both policies without entering evidence.
- **Metrics & partition caveats:** `Sent` counts sealed envelopes (including per-recipient dead-drop copies), not raw radio broadcasts. The tick 12–15 range-0 window in `combined` falls where no new traffic occurs; dead-drop-only delivery with zero radio links is verified separately at range 0 in `src/mobility/mobility.edge.test.ts`.
- **Scope boundary:** These measurements cover single-origin sensor faults with relay amplification and one-shot injected envelope tampering. Independent correlated faults across multiple distinct origins are not separated by origin deduplication (demonstrated live on seed `42` with faults on `A` and `D` in `src/consensus/shared-fault.test.ts`, and in `SHARED_ERROR_COUNTEREXAMPLE_TRACE` in `tests/evaluation/fixtures.ts`).

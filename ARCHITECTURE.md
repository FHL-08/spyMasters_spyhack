# Interface v1 · browser simulation

Neon owns the canonical TypeScript definitions in src/contracts/index.ts and the factory in src/engine/index.ts. React, Three.js via React Three Fiber, Vite, TypeScript, Zustand for UI state, Vitest and npm. Keep dependencies local to the build. No runtime network calls. Run from localhost for Web Crypto. Agree changes on the board before modifying the boundary.

```ts
export type Cell = [number, number] // x,z grid coordinates, north is -z
export type Vote = 'clear' | 'blocked'
export type Policy = 'sender' | 'origin'
export type Claim = {run:string, origin:string, seq:number, tick:number, cell:Cell, vote:Vote}
export type Receipt = {sender:string, claim:Claim} // verified, local only
export type Decision = {value:Vote|'unknown', clear:number, blocked:number}
export type Robot = {id:string, cell:Cell, active:boolean, target:Cell|null,
  decision:Decision, evidence:Receipt[]}
export type Frame = {tick:number, policy:Policy, hq:boolean, range:number,
  size:Cell, walls:Cell[], drops:Cell[], robots:Robot[], links:[string,string][],
  metrics:{wrong:number, unresolved:number, visited:number, sent:number, rejected:number}}
export type Control = {type:'hq', online:boolean} | {type:'range', cells:number}
  | {type:'fault'|'disable', id:string, on:boolean}
export interface Engine {
  snapshot():Frame
  step(inputs:Control[]):Promise<Frame>
}
export type Factory = (seed:number, policy:Policy)=>Promise<Engine>
```

Export createEngine of type Factory. Construct two fresh instances with the same integer seed. Default showcase seed 42. Use stable IDs A–F. Reset recreates both. Astra queues controls once per tick for both and awaits both steps before advancing. Pause freezes logical time. Frames are detached read-only views for the operator. Never pass the observer view to robot logic.

## Tick and module boundaries

1. Apply validated inputs. Range is finite and nonnegative, in cells. Zero disables radio. HQ online provides dispatch waypoints only. Offline removes central updates. Disabled robots neither move nor relay. Neon 2 supplies neighbours and route selection in src/mobility/index.ts using local map data, Euclidean radius and four-way movement.
2. Local sensors derive a claim. Neon 1 owns src/security/index.ts. Sign the immutable claim with the origin identity. Preserve that signature during forwarding. Authenticate sender and encrypt each hop using Web Crypto with fresh nonces and ephemeral session keys. Bind session, sender and recipient. Store sealed per-recipient copies at drops. Reject invalid identities, altered contents and replayed envelopes. Never log keys or raw readings. Let Neon publish concrete transport signatures immediately.
3. Deliver one hop per tick. Keep each forwarding sender distinct from the signed origin. A newly authenticated relay of a still-current claim differs from replaying the identical packet. Enforce a finite cache and expiry. A checkpoint preserves the depositor identity. Do not count the checkpoint as a witness.
4. Neon 3 exports decide(receipts:Receipt[], cell:Cell, now:number, policy:Policy):Decision in src/consensus/index.ts. Use verified current-run receipts only. Accept ages 0–20 ticks inclusive. For this cell count the latest report per sender or origin, respectively. Resolve equal timestamps by sequence for the same origin. Exclude conflicts at the same origin and sequence. Require at least two supporting votes and a strict majority, otherwise return unknown. No global agreement guarantee.
5. Move, score and emit. Count wrong and unresolved separately at the same scheduled decision points. Visited counts unique reachable cells visited so far. Sent counts attempted per-recipient transmissions. Rejected counts refused packets. Seed and logical time determine scenario behaviour. Cryptographic randomness stays independent. Compare semantic results rather than ciphertext.

## Integration checks

Neon supplies scripts for npm run dev, npm run build and npm test -- --run. Astra owns index.html and src/main.tsx. Until both branches exist, test modules in isolation and report gaps. A missing security implementation must be visible as unverified. Never silently substitute plaintext for a protected path.

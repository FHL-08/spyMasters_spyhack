import { Engine, Factory, Policy } from '../contracts'
import { decide } from '../consensus'
import { mobility } from '../mobility'
import { createSecurityNetwork } from '../security'
import { createEngineWithDeps } from './core'

export { buildScenario } from './scenario'
export type { ScenarioConfig } from './scenario'
export { createEngineWithDeps } from './core'
export type { EngineDeps } from './core'

/**
 * Canonical Operation Dead Drop simulation factory (Interface v1).
 * Routes all inter-robot and dead-drop messages through Web Crypto (Neon 1),
 * uses local-only mobility/link rules (Neon 2), and evaluates local receipts
 * via decide() (Neon 3).
 */
export const createEngine: Factory = async (seed: number, policy: Policy): Promise<Engine> => {
  return createEngineWithDeps(seed, policy, {
    createSecurityNetwork,
    mobility,
    decide,
  })
}

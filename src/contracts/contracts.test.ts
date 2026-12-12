import { describe, expect, it } from 'vitest'
import { cellKey, DEFAULT_SEED, MAX_RECEIPT_AGE_TICKS, ROBOT_IDS, sameCell } from './index'

describe('contracts v1', () => {
  it('exposes expected constants and cell helpers', () => {
    expect(DEFAULT_SEED).toBe(42)
    expect(MAX_RECEIPT_AGE_TICKS).toBe(20)
    expect(ROBOT_IDS).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect(sameCell([2, 3], [2, 3])).toBe(true)
    expect(sameCell([2, 3], [3, 2])).toBe(false)
    expect(cellKey([4, 7])).toBe('4,7')
  })
})

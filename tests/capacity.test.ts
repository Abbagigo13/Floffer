import { describe, expect, test } from 'bun:test'
import { describeFull, evaluateCapacity, type CapacityState } from '../server/capacity'
import { waitUntilFreeMs } from '../server/spend'

// Numbers from the live chain on 8 Dec: each miner takes cap / rate channels at once, and a reservation lapses
// a fixed number of blocks after its channel opens.
const state = (over: Partial<CapacityState> = {}): CapacityState => ({
  block: 1000n,
  cap: 35_460n,
  rate: 8_865n,
  reservations: [95n, 187n, 694n, 1088n].map((d) => ({ rateGnPerSec: 8_865n, lapsesAt: 1000n + d })),
  ...over,
})

describe('miner capacity', () => {
  test('a miner with four live reservations at its cap is full, and says when room opens', () => {
    const v = evaluateCapacity(state())
    expect(v.fits).toBe(false)
    expect(v.reason).toBe('fully_reserved')
    expect(v.reserved).toBe(35_460n)
    expect(v.blocksUntilFree).toBe(95n)
    expect(describeFull(v)).toContain('full capacity')
    expect(describeFull(v)).toContain('room opens in about 2 min')
  })

  test('a lapsed reservation frees a slot', () => {
    const v = evaluateCapacity(state({ reservations: [-23n, 187n, 694n, 1088n].map((d) => ({ rateGnPerSec: 8_865n, lapsesAt: 1000n + d })) }))
    expect(v.fits).toBe(true)
    expect(v.blocksUntilFree).toBe(0n)
  })

  test('a reservation about to lapse inside the inclusion margin does not count as free', () => {
    const v = evaluateCapacity(state({ reservations: [20n, 187n, 694n, 1088n].map((d) => ({ rateGnPerSec: 8_865n, lapsesAt: 1000n + d })) }))
    expect(v.fits).toBe(true)
    const tight = evaluateCapacity(state({ reservations: [20n, 187n, 694n, 1088n].map((d) => ({ rateGnPerSec: 8_865n, lapsesAt: 1000n + d })) }), 0n)
    expect(tight.fits).toBe(false)
  })

  test('no live calibration means no capacity at all', () => {
    const v = evaluateCapacity(state({ cap: 0n, reservations: [] }))
    expect(v.fits).toBe(false)
    expect(v.reason).toBe('no_cap')
    expect(describeFull(v)).toContain('no live capacity calibration')
  })

  test('the per-miner reservation limit applies even with spare rate', () => {
    const v = evaluateCapacity(state({ cap: 1_000_000n, maxReservations: 4 }))
    expect(v.fits).toBe(false)
    expect(v.reason).toBe('too_many_reservations')
  })

  test('with no rate set, one channel reserves the whole cap', () => {
    expect(evaluateCapacity(state({ rate: 0n, reservations: [] })).fits).toBe(true)
    expect(evaluateCapacity(state({ rate: 0n, reservations: [{ rateGnPerSec: 1n, lapsesAt: 5000n }] })).fits).toBe(false)
  })

  test('waits until the next slot but never longer than half an hour or less than half a minute', () => {
    expect(waitUntilFreeMs({ fits: false, reserved: 1n, cap: 1n, blocksUntilFree: 95n })).toBe(135_000)
    expect(waitUntilFreeMs({ fits: false, reserved: 1n, cap: 1n, blocksUntilFree: 1_000_000n })).toBe(30 * 60_000)
    expect(waitUntilFreeMs({ fits: false, reserved: 1n, cap: 1n, blocksUntilFree: 0n })).toBe(40_000)
    expect(waitUntilFreeMs({ fits: false, reserved: 1n, cap: 1n, blocksUntilFree: null })).toBe(600_000)
  })
})

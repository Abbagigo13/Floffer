import { describe, expect, test } from 'bun:test'
import { decideRecovery, parseChannel } from '../server/recover'

// Shapes taken from the live chain (toJSON and toHuman forms).
const open = { agent: '5A', miner: '5M', escrow: '10,000,000,000,000,000', sla: { maxTurns: '1', maxDuration: '1,200', reattestEvery: '1' }, openedAt: '1,027,400', state: 'Open' }
const pending = { ...open, openedAt: '1,031,200', state: { PendingAck: { ackDeadline: '1,031,800' } } }

describe('channel recovery decisions', () => {
  test('reads numbers with thousands separators and both state shapes', () => {
    expect(parseChannel(open)).toEqual({ state: 'open', ackDeadline: undefined, openedAt: 1_027_400, maxDuration: 1200 })
    expect(parseChannel(pending)?.ackDeadline).toBe(1_031_800)
    expect(parseChannel({ ...open, state: { open: null }, openedAt: 5, sla: { maxDuration: 7 } })).toMatchObject({ state: 'open', openedAt: 5, maxDuration: 7 })
    expect(parseChannel(null)).toBeNull()
    expect(parseChannel({ nothing: true })).toBeNull()
  })

  test('an open channel is refunded only after its maximum duration has passed', () => {
    const c = parseChannel(open)
    expect(decideRecovery(c, 1_028_600)).toBe('wait')
    expect(decideRecovery(c, 1_028_601)).toBe('timeout')
  })

  test('an unacknowledged force-open is refunded only after its ack window', () => {
    const c = parseChannel(pending)
    expect(decideRecovery(c, 1_031_800)).toBe('wait')
    expect(decideRecovery(c, 1_031_801)).toBe('expireForceOpen')
  })

  test('settled, closed or unknown channels are left alone', () => {
    expect(decideRecovery(parseChannel({ ...open, state: 'Closed' }), 9_999_999)).toBe('none')
    expect(decideRecovery(parseChannel({ ...open, state: { Settling: {} } }), 9_999_999)).toBe('none')
    expect(decideRecovery(null, 1)).toBe('none')
  })
})

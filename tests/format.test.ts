import { describe, expect, test } from 'bun:test'
import { formatCountdown, formatFlop, parseFlop, shortAddress, shortHash } from '../src/flop/format'

const ONE = 10n ** 18n

describe('formatFlop', () => {
  test('formats whole and fractional amounts without floating point', () => {
    expect(formatFlop(0n)).toBe('0')
    expect(formatFlop(ONE)).toBe('1')
    expect(formatFlop(ONE + ONE / 2n)).toBe('1.5')
    expect(formatFlop(66_572_226n * ONE)).toBe('66,572,226')
  })

  test('truncates (never rounds up) to the requested fraction digits', () => {
    expect(formatFlop(1_999_999_999_999_999_999n, 4)).toBe('1.9999')
    expect(formatFlop(ONE + 1n, 4)).toBe('1')
  })

  test('keeps precision beyond 2^53', () => {
    expect(formatFlop(9_007_199_254_740_993n * ONE)).toBe('9,007,199,254,740,993')
  })
})

describe('parseFlop', () => {
  test('parses decimal strings into 18-decimal raw units', () => {
    expect(parseFlop('1')).toBe(ONE)
    expect(parseFlop('10')).toBe(10n * ONE)
    expect(parseFlop('0.5')).toBe(ONE / 2n)
    expect(parseFlop(' 2.000000000000000001 ')).toBe(2n * ONE + 1n)
  })

  test('rejects anything that is not a plain non-negative decimal', () => {
    for (const bad of ['', '-1', '1e3', '1.0000000000000000001', 'abc', '1,5', '.5', '1.']) {
      expect(parseFlop(bad)).toBeNull()
    }
  })

  test('round-trips with formatFlop', () => {
    expect(formatFlop(parseFlop('123.456')!, 6)).toBe('123.456')
  })
})

describe('display helpers', () => {
  test('shortens hashes and addresses', () => {
    expect(shortHash('0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800')).toBe('0x918abd…d800')
    expect(shortAddress('5CcDr5BcVWGqdyk7EK3S43PPd4E1yTFHPMGjtjqvRLttgXtw')).toBe('5CcDr5…ttgXtw')
    expect(shortAddress('short')).toBe('short')
  })

  test('formats countdowns', () => {
    expect(formatCountdown(0)).toBe('now')
    expect(formatCountdown(-5)).toBe('now')
    expect(formatCountdown(45_000)).toBe('45s')
    expect(formatCountdown(125_000)).toBe('2m 5s')
    expect(formatCountdown(3_720_000)).toBe('1h 2m')
  })
})

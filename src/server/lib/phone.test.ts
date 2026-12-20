import { describe, expect, it } from 'vitest'
import { formatPkPhone, normalizeEmail, normalizePkPhone, toWhatsAppId } from '../lib/phone'

describe('Pakistan phone normalisation', () => {
  it.each([
    ['0300 1234567', '+923001234567'],
    ['03001234567', '+923001234567'],
    ['300-1234567', '+923001234567'],
    ['+92 300 1234567', '+923001234567'],
    ['+92-300-1234567', '+923001234567'],
    ['0092 321 7654321', '+923217654321'],
    ['92 345 9087654', '+923459087654'],
    ['(0333) 555 1234', '+923335551234'],
    ['923025551234', '+923025551234'],
  ])('normalises %s', (input, expected) => expect(normalizePkPhone(input)).toBe(expected))

  it.each(['', null, undefined, '12345', '0300123', '+1 415 555 2671', '0400 1234567', '0300 12345678', 'abc', '+92 300 123456'])('rejects %s', (input) => {
    expect(normalizePkPhone(input as string)).toBeNull()
  })

  it('formats for display as +92 3xx xxxxxxx', () => expect(formatPkPhone('+923001234567')).toBe('+92 300 1234567'))
  it('gives WhatsApp digits only', () => expect(toWhatsAppId('+923001234567')).toBe('923001234567'))
  it('normalises emails', () => {
    expect(normalizeEmail('  Ayesha@Example.COM ')).toBe('ayesha@example.com')
    expect(normalizeEmail('nope')).toBeNull()
  })
})

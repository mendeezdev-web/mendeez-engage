import { afterEach, describe, expect, it, vi } from 'vitest'
import { pbkdf2Sync } from 'node:crypto'
import { safeNext } from './redirect'
import { canAccess, type Role } from './roles'
import { sessionKey } from './session'
import { verifyPassword } from './password'

afterEach(() => vi.unstubAllEnvs())

describe('safeNext', () => {
  it.each([
    ['//evil.com', null], ['/\\evil.com', null], ['https://x', null], ['evil', null], ['', null],
    ['/ok?x=1', '/ok?x=1'], ['/campaigns/new/email', '/campaigns/new/email'],
  ])('%s', (input, out) => expect(safeNext(input)).toBe(out))
})

describe('sessionKey', () => {
  it('throws in production without a strong secret', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('AUTH_SECRET', '')
    expect(() => sessionKey()).toThrow()
    vi.stubEnv('AUTH_SECRET', 'short')
    expect(() => sessionKey()).toThrow()
    vi.stubEnv('AUTH_SECRET', 'x'.repeat(32))
    expect(() => sessionKey()).not.toThrow()
  })
  it('falls back in development', () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('AUTH_SECRET', '')
    expect(() => sessionKey()).not.toThrow()
  })
})

describe('canAccess', () => {
  const paths = ['/', '/reports/dashboard', '/audience/segments', '/audience/profiles/p1', '/campaigns', '/inbox', '/events', '/settings/team']
  const expected: Record<Role, boolean[]> = {
    admin: [true, true, true, true, true, true, true, true],
    manager: [true, true, true, true, true, true, true, false],
    executive: [true, true, true, true, true, false, true, false],
    support: [false, false, false, true, false, true, false, false],
    viewer: [false, true, false, false, false, false, false, false],
  }
  for (const role of Object.keys(expected) as Role[])
    it(role, () => expect(paths.map((p) => canAccess(role, p))).toEqual(expected[role]))
})

describe('verifyPassword', () => {
  const hash = pbkdf2Sync('right', 'salt', 100000, 32, 'sha256').toString('hex')
  it('accepts the right password only', () => {
    expect(verifyPassword('right', 'salt', hash)).toBe(true)
    expect(verifyPassword('wrong', 'salt', hash)).toBe(false)
    expect(verifyPassword('right', 'salt', 'abcd')).toBe(false)
  })
})

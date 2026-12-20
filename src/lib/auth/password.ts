import { pbkdf2Sync, timingSafeEqual } from 'node:crypto'

export function verifyPassword(password: string, salt: string, hash: string) {
  const a = pbkdf2Sync(password, salt, 100000, 32, 'sha256')
  const b = Buffer.from(hash, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

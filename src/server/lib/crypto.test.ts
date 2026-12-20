import { describe, expect, it } from 'vitest'
import { hmacSha256, safeEqual, toBase64, toHex, verifyBearer, verifyHexHmac, verifyMetaSignature, verifyShopifyHmac, verifySvix } from './crypto'

// Webhook signatures are computed over the RAW request body, byte for byte: re-serialised JSON must not verify.
const raw = '{ "id": 1001,\n  "note": "caf\u00e9",  "total": "3500.00" }'
const reserialised = JSON.stringify(JSON.parse(raw))

describe('webhook signatures use the raw body', () => {
  it('Shopify: base64 HMAC-SHA256 in X-Shopify-Hmac-Sha256', async () => {
    const sig = toBase64(await hmacSha256('shopify-secret', raw))
    expect(await verifyShopifyHmac('shopify-secret', raw, sig)).toBe(true)
    expect(await verifyShopifyHmac('shopify-secret', raw.replace('1001', '1002'), sig)).toBe(false)
    expect(await verifyShopifyHmac('wrong', raw, sig)).toBe(false)
    expect(await verifyShopifyHmac('shopify-secret', raw, null)).toBe(false)
    expect(await verifyShopifyHmac('', raw, sig)).toBe(false)
  })

  it('Meta / WhatsApp: sha256=<hex> in X-Hub-Signature-256', async () => {
    const sig = 'sha256=' + toHex(await hmacSha256('app-secret', raw))
    expect(await verifyMetaSignature('app-secret', raw, sig)).toBe(true)
    expect(await verifyMetaSignature('app-secret', raw, sig.replace('sha256=', ''))).toBe(false)
    expect(await verifyMetaSignature('other', raw, sig)).toBe(false)
  })

  it('OMS / SMS: hex HMAC with optional sha256= prefix', async () => {
    const hex = toHex(await hmacSha256('oms-secret', raw))
    expect(await verifyHexHmac('oms-secret', raw, hex)).toBe(true)
    expect(await verifyHexHmac('oms-secret', raw, `sha256=${hex.toUpperCase()}`)).toBe(true)
    expect(await verifyHexHmac('oms-secret', raw, 'deadbeef')).toBe(false)
  })

  it('a body that was parsed and re-serialised no longer verifies (why routes must read request.text())', async () => {
    expect(reserialised).not.toBe(raw)
    const sig = toBase64(await hmacSha256('s', raw))
    expect(await verifyShopifyHmac('s', reserialised, sig)).toBe(false)
  })

  it('Svix (Resend): signed over id.timestamp.body, rejects stale timestamps', async () => {
    const secretBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])
    const secret = 'whsec_' + toBase64(secretBytes)
    const ts = String(Math.floor(Date.now() / 1000))
    const sig = toBase64(await hmacSha256(secretBytes, `msg_1.${ts}.${raw}`))
    const h = { id: 'msg_1', timestamp: ts, signature: `v1,${sig}` }
    expect(await verifySvix(secret, raw, h)).toBe(true)
    expect(await verifySvix(secret, reserialised, h)).toBe(false)
    expect(await verifySvix(secret, raw, { ...h, signature: `v1,AAAA v1,${sig}` })).toBe(true) // several signatures allowed (key rotation)
    expect(await verifySvix(secret, raw, { ...h, timestamp: String(Number(ts) - 3600) })).toBe(false)
  })
})

describe('cron / drain bearer secret', () => {
  it('accepts only the exact secret', () => {
    expect(verifyBearer('Bearer s3cret', 's3cret')).toBe(true)
    expect(verifyBearer('bearer s3cret', 's3cret')).toBe(true)
    expect(verifyBearer('Bearer s3cret ', 's3cret')).toBe(true)
    expect(verifyBearer('Bearer s3cre', 's3cret')).toBe(false)
    expect(verifyBearer('Bearer s3cretx', 's3cret')).toBe(false)
    expect(verifyBearer('s3cret', 's3cret')).toBe(false)
    expect(verifyBearer('Basic s3cret', 's3cret')).toBe(false)
    expect(verifyBearer(null, 's3cret')).toBe(false)
    expect(verifyBearer(undefined, 's3cret')).toBe(false)
  })

  it('an unset secret can never be matched (fails closed)', () => {
    expect(verifyBearer('Bearer ', '')).toBe(false)
    expect(verifyBearer('Bearer anything', '')).toBe(false)
    expect(verifyBearer('Bearer anything', undefined)).toBe(false)
  })

  it('safeEqual handles different lengths and unicode', () => {
    expect(safeEqual('abc', 'abc')).toBe(true)
    expect(safeEqual('abc', 'abd')).toBe(false)
    expect(safeEqual('abc', 'abcd')).toBe(false)
    expect(safeEqual('', '')).toBe(true)
    expect(safeEqual('caf\u00e9', 'caf\u00e9')).toBe(true)
  })
})

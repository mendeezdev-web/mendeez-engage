// Minimal AWS Signature V4 (enough for SES v2 SendEmail from a server route).
import { hmacSha256, sha256Hex, toHex } from './crypto'

export async function signAwsRequest(opts: {
  method: string; host: string; path: string; region: string; service: string; body: string
  accessKeyId: string; secretAccessKey: string; now?: Date
}): Promise<Record<string, string>> {
  const now = opts.now ?? new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '') // 20261220T101500Z
  const dateStamp = amzDate.slice(0, 8)
  const payloadHash = await sha256Hex(opts.body)
  const canonicalHeaders = `content-type:application/json\nhost:${opts.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date'
  const canonicalRequest = [opts.method, opts.path, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scope = `${dateStamp}/${opts.region}/${opts.service}/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonicalRequest)].join('\n')
  let k: ArrayBuffer = await hmacSha256(`AWS4${opts.secretAccessKey}`, dateStamp)
  k = await hmacSha256(new Uint8Array(k), opts.region)
  k = await hmacSha256(new Uint8Array(k), opts.service)
  k = await hmacSha256(new Uint8Array(k), 'aws4_request')
  const signature = toHex(await hmacSha256(new Uint8Array(k), stringToSign))
  return {
    'Content-Type': 'application/json',
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${opts.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  }
}

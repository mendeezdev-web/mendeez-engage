export type SendResult =
  | { ok: true; providerMessageId: string; raw?: unknown }
  | { ok: false; retriable: boolean; error: string; code?: string | number; permanent?: 'invalid_number' | 'hard_bounce' | 'template' | 'policy'; retryAfterSeconds?: number
      /** The provider MAY have accepted the message (timeout, connection reset, 2xx without an id). Resending could duplicate it. */
      ambiguous?: boolean }

export function httpFailure(status: number, body: string, retryAfter?: string | null): SendResult {
  const retriable = status === 429 || status >= 500 || status === 408
  const ra = retryAfter ? Number(retryAfter) : NaN
  return { ok: false, retriable, error: `HTTP ${status}: ${body.slice(0, 300)}`, code: status, ...(Number.isFinite(ra) ? { retryAfterSeconds: ra } : {}) }
}

/** Timeouts / resets after the request was written: the provider may have processed it. Refused connections / DNS failures never reached it. */
const AMBIGUOUS_NETWORK = /timeout|timed out|aborted|abort|reset|hang up|terminated|other side closed|epipe/i

export function networkFailure(e: unknown): SendResult {
  const name = e instanceof Error ? e.name : ''
  const msg = e instanceof Error ? e.message : String(e)
  const code = (e as { cause?: { code?: string } } | null)?.cause?.code ?? ''
  const ambiguous = name === 'TimeoutError' || name === 'AbortError' || name === 'SyntaxError' /* unparsable 2xx body */ || AMBIGUOUS_NETWORK.test(msg) || AMBIGUOUS_NETWORK.test(code)
  return { ok: false, retriable: true, error: `network: ${msg}`, ...(ambiguous ? { ambiguous: true } : {}) }
}

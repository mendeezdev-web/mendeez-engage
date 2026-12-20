import 'server-only'
// Shared helpers for the /api route handlers: consistent JSON error shape, zod body parsing, crash-safe wrapper.
//
// Error shape (every non-2xx JSON response):  { "error": "<human message>", "code": "<machine code>", "details"?: ... }
import { NextResponse } from 'next/server'
import { z } from 'zod'

export type ErrorCode =
  | 'bad_request' | 'invalid_json' | 'validation_failed' | 'unauthorized' | 'forbidden' | 'not_found'
  | 'payload_too_large' | 'unprocessable' | 'rate_limited' | 'internal_error' | 'locked'

const DEFAULT_CODE: Record<number, ErrorCode> = {
  400: 'bad_request', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 413: 'payload_too_large', 422: 'unprocessable', 429: 'rate_limited', 500: 'internal_error',
}

export function json(data: unknown, status = 200, headers?: HeadersInit): NextResponse {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store', ...(headers as Record<string, string> | undefined) } })
}

export function fail(status: number, error: string, opts: { code?: ErrorCode; details?: unknown; headers?: HeadersInit } = {}): NextResponse {
  return json({ error, code: opts.code ?? DEFAULT_CODE[status] ?? 'bad_request', ...(opts.details !== undefined ? { details: opts.details } : {}) }, status, opts.headers)
}

/** Plain-text response (webhook acknowledgements: providers only look at the status code). */
export function text(body: string, status = 200, headers?: HeadersInit): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...(headers as Record<string, string> | undefined) } })
}

export type Parsed<T> = { ok: true; data: T } | { ok: false; res: NextResponse }

/** Parse a JSON request body against a zod schema. 400 for malformed JSON, 422 for schema violations. */
export async function parseJson<S extends z.ZodType>(req: Request, schema: S, opts: { headers?: HeadersInit } = {}): Promise<Parsed<z.infer<S>>> {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return { ok: false, res: fail(400, 'invalid JSON body', { code: 'invalid_json', headers: opts.headers }) }
  }
  return validate(raw, schema, opts)
}

export function validate<S extends z.ZodType>(raw: unknown, schema: S, opts: { headers?: HeadersInit } = {}): Parsed<z.infer<S>> {
  const r = schema.safeParse(raw)
  if (r.success) return { ok: true, data: r.data }
  const details = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
  return { ok: false, res: fail(422, `invalid request: ${details.slice(0, 3).map((d) => `${d.path || 'body'} ${d.message}`).join('; ')}`, { code: 'validation_failed', details, headers: opts.headers }) }
}

/** Parse query-string parameters (first value of each key) against a zod schema. */
export function parseQuery<S extends z.ZodType>(req: Request, schema: S): Parsed<z.infer<S>> {
  return validate(Object.fromEntries(new URL(req.url).searchParams), schema)
}

type Handler<A extends unknown[]> = (req: Request, ...rest: A) => Promise<Response> | Response

/**
 * Wraps a route handler: any thrown error is logged and becomes a JSON 500, so webhook senders (Shopify, Meta, the OMS, pg_net)
 * see a failure status and retry instead of silently losing the event.
 */
export function safe<A extends unknown[]>(name: string, fn: Handler<A>): (req: Request, ...rest: A) => Promise<Response> {
  return async (req, ...rest) => {
    try {
      return await fn(req, ...rest)
    } catch (e) {
      console.error(`[api] ${req.method} ${name} failed`, e)
      return fail(500, 'internal error')
    }
  }
}

/** Raw request body as text (needed untouched for HMAC verification: never re-serialise parsed JSON). */
export const rawBody = (req: Request): Promise<string> => req.text()

/** Best-effort JSON.parse that returns null instead of throwing. */
export function tryParse<T = unknown>(s: string): T | null {
  try {
    return JSON.parse(s) as T
  } catch {
    return null
  }
}

export const idParam = z.guid()

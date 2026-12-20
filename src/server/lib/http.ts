// Outbound HTTP for provider calls: never cached, and bounded in time so a hung provider cannot pin a consumer
// (a timeout surfaces as a network error, which every provider adapter already treats as retriable).
export const HTTP_TIMEOUT_MS = 20_000

export function httpFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  return fetch(input, { cache: 'no-store', signal: init.signal ?? AbortSignal.timeout(HTTP_TIMEOUT_MS), ...init })
}

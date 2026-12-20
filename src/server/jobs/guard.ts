// Runs one job step; a failure is logged and reported, never thrown, so one broken step cannot block the others in a cron call.
export interface StepResult { name: string; ok: boolean; ms: number; error?: string }

export async function guard(name: string, fn: () => Promise<unknown>): Promise<StepResult> {
  const t0 = Date.now()
  try {
    await fn()
    return { name, ok: true, ms: Date.now() - t0 }
  } catch (e) {
    console.error(`cron step ${name} failed`, e)
    return { name, ok: false, ms: Date.now() - t0, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Runs steps one after another through guard(). */
export async function runSteps(steps: Array<[string, () => Promise<unknown>]>): Promise<StepResult[]> {
  const out: StepResult[] = []
  for (const [name, fn] of steps) out.push(await guard(name, fn))
  return out
}

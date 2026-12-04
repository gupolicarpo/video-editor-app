/**
 * HTTP timeout policy for the main process.
 *
 * Every network call used to inherit Node's default, which on a stalled
 * connection means "never returns". That is worse than an error: the Seedance
 * generation lock stays taken (`generationRunning`), so the next attempt is
 * refused with "já existe uma geração em andamento" until the app restarts.
 *
 * `installFetchTimeout()` patches the global once, at boot, so every current
 * and future call site is covered. A caller that brings its own AbortSignal
 * keeps full control and is never overridden.
 *
 * The default is generous (5 min) on purpose: the same wrapper also covers the
 * video download, and 120 s was not enough for a 1080p take on a slow link.
 * Five minutes still bounds the hang that used to lock the generation forever.
 */
const DEFAULT_TIMEOUT_MS = 300_000

type FetchInput = Parameters<typeof fetch>[0]
type FetchInit = Parameters<typeof fetch>[1]

/** Fetch with a deadline. Use this in new code instead of a bare `fetch`. */
export function fetchWithTimeout(
  input: FetchInput,
  init: FetchInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): ReturnType<typeof fetch> {
  if (init?.signal) return fetch(input, init)
  return fetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) })
}

let installed = false

/**
 * Apply the deadline to the process-wide `fetch`. Idempotent; call once from
 * the entry point (and from the MCP entry point, which is a separate process).
 */
export function installFetchTimeout(timeoutMs = DEFAULT_TIMEOUT_MS): void {
  if (installed) return
  installed = true
  const original = globalThis.fetch
  globalThis.fetch = ((input: FetchInput, init?: FetchInit) => {
    if (init?.signal) return original(input, init)
    return original(input, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  }) as typeof fetch
}

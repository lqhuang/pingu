import { buildSite } from '@pingu/core'
import { until } from 'effection'

export function* build(root: string, single: string | undefined, dest: string) {
  const controller = new AbortController()
  const pending = buildSite(root, single, dest, controller.signal)
  try {
    return yield* until(pending)
  } finally {
    // Joining after abort keeps the enclosing scope alive until Waku and staging are gone.
    controller.abort()
    yield* until(pending.catch(() => undefined))
  }
}

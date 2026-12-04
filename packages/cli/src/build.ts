import type { AssetsMode, PreviewUpdate } from '@pingu/core'

import { buildSite } from '@pingu/core'
import { until } from 'effection'

export function* build(
  root: string,
  single: string | undefined,
  dest: string,
  config?: string,
  mode: AssetsMode = 'bundle',
  preview?: PreviewUpdate,
) {
  const controller = new AbortController()
  const pending = buildSite(
    root,
    single,
    dest,
    controller.signal,
    config,
    mode,
    preview,
  )
  try {
    return yield* until(pending)
  } finally {
    // Joining after abort keeps the enclosing scope alive until Waku and staging are gone.
    controller.abort()
    yield* until(pending.catch(() => undefined))
  }
}

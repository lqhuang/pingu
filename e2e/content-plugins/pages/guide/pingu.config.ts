import type { PinguConfig } from '@pingu/core'

import { markdoc } from '@pingu/plugin-markdoc'

export default {
  formats: { '.md': markdoc() },
  markdown(md) {
    md.set({ breaks: true })
  },
} satisfies PinguConfig

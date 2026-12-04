import type { PinguConfig } from '@pingu/core'

import { knap } from '@pingu/plugin-knap'
import { markdoc } from '@pingu/plugin-markdoc'

export default {
  formats: {
    '.md': ({ text }) => ({
      render: () => ({ markdown: `${text}\n\nParent format` }),
    }),
    '.knap': knap({ variables: { product: 'Pingu' } }),
    '.mdoc': markdoc({
      tags: {
        counter: {
          render: 'Counter',
          selfClosing: true,
          attributes: { href: { type: String } },
        },
      },
      components: './_components/markdoc.ts',
    }),
  },
  markdown(md) {
    md.set({ typographer: true })
  },
} satisfies PinguConfig

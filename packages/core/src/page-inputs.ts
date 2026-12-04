import type { Plugin } from 'vite'

import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** Waku runs a separate Vite build for each environment, in a child process. */
export function pageInputs(manifest: string): Plugin {
  const files = new Set<string>()
  return {
    name: 'pingu:page-inputs',
    config: () => ({
      // CSS imports and inlined images need not appear in the JS module graph.
      css: {
        postcss: {
          plugins: [
            {
              postcssPlugin: 'pingu:css-inputs',
              OnceExit(_, { result }) {
                for (const message of result.messages) {
                  if (
                    message.type === 'dependency' &&
                    typeof message['file'] === 'string'
                  )
                    files.add(message['file'])
                }
              },
            },
          ],
        },
      },
      build: {
        assetsInlineLimit(file) {
          files.add(file)
          return undefined // Keep Vite's inline limit.
        },
      },
    }),
    generateBundle(_, bundle) {
      for (const id of this.getModuleIds()) files.add(id.replace(/\?.*$/, ''))
      for (const output of Object.values(bundle)) {
        if (output.type === 'asset')
          for (const file of output.originalFileNames)
            files.add(resolve(this.environment.config.root, file))
      }
      appendFileSync(manifest, JSON.stringify([...files]) + '\n')
      files.clear()
    },
  }
}

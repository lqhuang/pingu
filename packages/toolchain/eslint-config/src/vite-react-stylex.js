import { defineConfig } from 'eslint/config'

import { baseConfig } from './base.js'
import { reactExtends, stylexConfig } from './lib/react.js'
import { withTypeScriptBase } from './lib/typescript.js'
import { viteExtends } from './lib/vite.js'

export const config = defineConfig(
  ...baseConfig,
  withTypeScriptBase({
    extends: [...reactExtends, stylexConfig, ...viteExtends],
  }),
)

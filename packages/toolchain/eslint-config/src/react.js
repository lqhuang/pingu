import { defineConfig } from 'eslint/config'

import { baseConfig } from './base.js'
import { reactExtends } from './lib/react.js'
import { withTypeScriptBase } from './lib/typescript.js'

export const config = defineConfig(
  ...baseConfig,
  withTypeScriptBase({ extends: reactExtends }),
)

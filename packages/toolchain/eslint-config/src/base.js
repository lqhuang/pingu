import { defineConfig } from 'eslint/config'

import { customIgnores, packageJsonConfig } from './lib/misc.js'
import { withTypeScriptBase } from './lib/typescript.js'

export const baseConfig = defineConfig([customIgnores, packageJsonConfig])

export const config = defineConfig([
  customIgnores,
  packageJsonConfig,
  withTypeScriptBase(),
])

/** @import { ConfigWithExtends } from '@eslint/config-helpers' */
import packageJson from 'eslint-package-json'
import { globalIgnores } from 'eslint/config'

/** @type { ConfigWithExtends } */
export const packageJsonConfig = {
  files: ['**/package.json'],
  plugins: { 'package-json': packageJson },
  extends: [packageJson.configs.all],
  rules: {
    // https://github.com/sindresorhus/eslint-package-json/blob/main/docs/rules/require-types-in-exports.md
    // Doesn't support type file ends with `.ts` directly now
    'package-json/require-types-in-exports': 'off',
    // https://github.com/sindresorhus/eslint-package-json/blob/main/docs/rules/sort-properties.md
    'package-json/sort-properties': 'off',
  },
}

export const customIgnores = globalIgnores([
  '**/node_modules/**',
  '**/dist/**',
  '**/.emit/**',
  '**/.references/**',
  '**/*.md',
])

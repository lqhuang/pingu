/** @import { ExtendsElement } from '@eslint/config-helpers' */

import eslintReact from '@eslint-react/eslint-plugin'
import { rules } from '@stylexjs/eslint-plugin'
import reactHooks from 'eslint-plugin-react-hooks'
import reactYouMightNotNeedAnEffect from 'eslint-plugin-react-you-might-not-need-an-effect'

// import { reactRefresh } from 'eslint-plugin-react-refresh'

/** @type { ExtendsElement[] } */
export const reactExtends = [
  eslintReact.configs['recommended-typescript'],
  reactHooks.configs.flat['recommended-latest'],
  reactYouMightNotNeedAnEffect.configs.strict,
  // reactRefresh.configs.recommended(),
]

const stylexRules = {
  '@stylexjs/no-unused': 'warn',
  '@stylexjs/no-legacy-contextual-styles': 'error',
  '@stylexjs/sort-keys': ['error', { order: 'recess' }],
}
/** @type { ExtendsElement } */ // @ts-ignore
export const stylexConfig = {
  plugins: {
    // @ts-ignore
    '@stylexjs': { rules },
  },
  // @ts-ignore
  rules: { ...stylexRules },
}

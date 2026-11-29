/** @import { ExtendsElement } from '@eslint/config-helpers' */

import { reactRefresh } from 'eslint-plugin-react-refresh'

export const viteExtends = [reactRefresh.configs.vite()]

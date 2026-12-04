import { createUnplugin } from 'unplugin'

import { compileLabel } from './label.ts'

export const labelPlugin = createUnplugin(() => ({
  name: 'fixture-label',
  transformInclude: id => id.endsWith('/label.js'),
  transform: compileLabel,
}))

#!/usr/bin/env node
import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

import { exit, main, until } from 'effection'

import { build } from './build.ts'
import { dev } from './dev.ts'

const usage =
  'Usage: pingu dev [directory | content-file] [--config file] [--assets-mode=direct|bundle] [--port 3000]\n       pingu build [directory] [--config file] [--assets-mode=direct|bundle]'

await main(function* (args) {
  try {
    const {
      values,
      positionals: [command, path = '.', ...extra],
    } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        port: { type: 'string' },
        config: { type: 'string' },
        'assets-mode': { type: 'string', default: 'bundle' },
        help: { type: 'boolean', short: 'h' },
      },
    })
    if (values.help) {
      console.log(usage)
      return
    }
    if (
      (command !== 'dev' && command !== 'build') ||
      extra.length ||
      (command === 'build' && values.port !== undefined)
    )
      throw new Error(usage)
    const mode = values['assets-mode']
    if (mode !== 'bundle' && mode !== 'direct')
      throw new Error('expected --assets-mode=direct or --assets-mode=bundle')
    const input = yield* until(realpath(path))
    const stats = yield* until(stat(input))
    const root = stats.isDirectory() ? input : dirname(input)
    const single = stats.isDirectory() ? undefined : basename(input)
    if (single && !(command === 'dev' && stats.isFile())) throw new Error(usage)
    const config =
      values.config === undefined
        ? undefined
        : yield* until(realpath(values.config))
    if (command === 'dev') {
      const port = Number(values.port ?? 3000)
      if (!Number.isInteger(port) || port < 0 || port > 65535)
        throw new Error('expected --port between 0 and 65535')
      yield* dev(root, single, port, config, mode)
    } else {
      const dest = join(root, 'dist')
      yield* build(root, undefined, dest, config, mode)
      console.log(`Built ${dest}`)
    }
  } catch (cause) {
    yield* exit(1, cause instanceof Error ? cause.message : String(cause))
  }
})

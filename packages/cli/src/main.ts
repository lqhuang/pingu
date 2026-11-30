#!/usr/bin/env node
import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

import { exit, main, until } from 'effection'

import { build } from './build.ts'
import { dev } from './dev.ts'

const usage =
  'Usage: pingu dev [directory | file.md | file.mdx] [--port 3000]\n       pingu build [directory]'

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
    const input = yield* until(realpath(path))
    const stats = yield* until(stat(input))
    const root = stats.isDirectory() ? input : dirname(input)
    const single = stats.isDirectory() ? undefined : basename(input)
    if (
      single &&
      !(command === 'dev' && stats.isFile() && /\.mdx?$/.test(single))
    )
      throw new Error(usage)
    if (command === 'dev') {
      const port = Number(values.port ?? 3000)
      if (!Number.isInteger(port) || port < 0 || port > 65535)
        throw new Error('expected --port between 0 and 65535')
      yield* dev(root, single, port)
    } else {
      const dest = join(root, 'dist')
      yield* build(root, undefined, dest)
      console.log(`Built ${dest}`)
    }
  } catch (cause) {
    yield* exit(1, cause instanceof Error ? cause.message : String(cause))
  }
})

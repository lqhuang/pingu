import type { DiscoveryInput, SitePlan } from './discover.ts'

import { once } from 'node:events'
import {
  constants,
  existsSync,
  lstatSync,
  readdirSync,
  renameSync,
} from 'node:fs'
import {
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { Worker } from 'node:worker_threads'

import { glob } from 'tinyglobby'

import { outputName, SourceError } from './paths.ts'
import { renderWaku } from './waku.ts'

export type { ContentEntry, PageProps, PinguConfig } from './types.ts'

async function plan(input: DiscoveryInput, signal: AbortSignal) {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./plan-worker.ts', import.meta.url), {
    workerData: input,
  })
  try {
    const [site] = await Promise.race([
      once(worker, 'message', { signal }) as Promise<[SitePlan]>,
      once(worker, 'exit', { signal }).then(() => {
        throw new Error('configuration worker exited without a page plan')
      }),
    ])
    return site
  } finally {
    await worker.terminate()
  }
}

const marker = '.pingu-output'

export async function buildSite(
  root: string,
  single: string | undefined,
  dest: string,
  signal: AbortSignal,
) {
  const work = await mkdtemp(join(dirname(dest), '.pingu-build-'))
  try {
    // Check the output volume, not the OS: macOS can mount either kind of filesystem.
    const caseSensitive = !existsSync(
      join(dirname(work), basename(work).toUpperCase()),
    )
    const site = await plan({ root, single, caseSensitive }, signal)
    const { directory, assets } = await renderWaku(site, work, signal)
    for (const [name, file] of assets) site.copies.set(name, join(root, file))
    for (const [name, source] of site.copies) {
      signal.throwIfAborted()
      const input = relative(root, await realpath(source))
      if (isAbsolute(input) || input === '..' || input.startsWith(`..${sep}`))
        throw new SourceError(source, 'asset is outside the page root')
      const target = join(directory, name)
      try {
        await mkdir(dirname(target), { recursive: true })
        await copyFile(source, target, constants.COPYFILE_EXCL)
      } catch (cause) {
        throw new SourceError(
          source,
          `cannot publish /${name}: ${String(cause)}`,
        )
      }
    }
    const files = new Set(
      await glob('**/*', {
        cwd: directory,
        dot: true,
        followSymbolicLinks: false,
      }),
    )
    await writeFile(join(directory, marker), '', { flag: 'wx' })
    signal.throwIfAborted()
    const previous = lstatSync(dest, { throwIfNoEntry: false })
    if (
      previous &&
      (!previous.isDirectory() ||
        (readdirSync(dest).length &&
          !lstatSync(join(dest, marker), { throwIfNoEntry: false })?.isFile()))
    ) {
      throw new SourceError(
        dest,
        'refusing to replace a non-empty output not created by Pingu',
      )
    }
    // Keep the backup outside the work directory so even a failed rollback preserves it.
    const backup = work + '-previous'
    if (previous) renameSync(dest, backup)
    try {
      renameSync(directory, dest)
    } catch (cause) {
      if (previous) renameSync(backup, dest)
      throw cause
    }
    if (previous) await rm(backup, { recursive: true })
    return {
      files,
      rendered: new Set(site.pages.map(page => outputName(page.entry.url))),
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

import type { AssetGroup } from './asset-host.ts'
import type { DiscoveryInput, SitePlan } from './discover.ts'
import type { AssetsMode } from './types.ts'

import { createHash } from 'node:crypto'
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

import { assetHost } from './asset-host.ts'
import { outputName, SourceError, trackOutputPaths } from './paths.ts'
import { renderWaku } from './waku.ts'

export { configFiles } from './content-config.ts'
export { readFrontMatter } from './markdown.ts'
export { defineMarkupContent } from './types.ts'
export type {
  AssetsMode,
  ContentData,
  ContentEntry,
  MarkupContent,
  PageProps,
  PinguConfig,
  PreparedContent,
  RenderContext,
} from './types.ts'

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

export interface PublishedSite {
  files: Set<string>
  rendered: Set<string>
  pageKey?: string
  pageInputs: Set<string>
}

export interface PreviewUpdate {
  previous: PublishedSite | undefined
  changed: Set<string>
  configure(
    groups: AssetGroup[],
    pageInputs: Set<string>,
    signal: AbortSignal,
  ): Promise<void>
}

async function publishFile(directory: string, name: string, source: string) {
  const target = join(directory, name)
  try {
    await mkdir(dirname(target), { recursive: true })
    await copyFile(source, target, constants.COPYFILE_EXCL)
  } catch (cause) {
    throw new SourceError(source, `cannot publish /${name}: ${String(cause)}`)
  }
}

export async function buildSite(
  root: string,
  single: string | undefined,
  dest: string,
  signal: AbortSignal,
  config?: string,
  assetsMode: AssetsMode = 'bundle',
  preview?: PreviewUpdate,
): Promise<PublishedSite> {
  const work = await mkdtemp(join(dirname(dest), '.pingu-build-'))
  try {
    // Check the output volume, not the OS: macOS can mount either kind of filesystem.
    const caseSensitive = !existsSync(
      join(dirname(work), basename(work).toUpperCase()),
    )
    const site = await plan(
      { root, single, caseSensitive, config, assetsMode },
      signal,
    )
    const { groups, copies, pages, entries, rootComponent, mdx } = site
    // A fresh Waku build can change client hashes even for identical inputs. Compare
    // the page plan and its actual source dependencies, not the generated HTML.
    const pageKey =
      preview && groups.length
        ? createHash('sha256')
            .update(
              JSON.stringify([
                pages,
                entries,
                rootComponent,
                mdx?.urls,
                mdx?.generated,
                [...copies],
              ]),
            )
            .digest('hex')
        : undefined
    const lastSite = preview?.previous
    const checkDevPaths = (files: Set<string>) => {
      const claim = trackOutputPaths(caseSensitive)
      for (const file of files) claim(file, `site output /${file}`)
      for (const group of groups)
        for (const entry of group.entries)
          claim(outputName(entry.url), entry.source)
    }
    if (
      preview &&
      pageKey &&
      lastSite?.pageKey === pageKey &&
      ![...preview.changed].some(file => lastSite.pageInputs.has(file))
    ) {
      checkDevPaths(lastSite.files)
      await preview.configure(groups, lastSite.pageInputs, signal)
      return lastSite
    }
    const { directory, assets, inputs } = await renderWaku(
      site,
      work,
      signal,
      !!pageKey,
    )
    for (const [name, file] of assets) site.copies.set(name, join(root, file))
    for (const [name, source] of site.copies) {
      signal.throwIfAborted()
      inputs.add(source)
      const input = relative(root, await realpath(source))
      if (isAbsolute(input) || input === '..' || input.startsWith(`..${sep}`))
        throw new SourceError(source, 'asset is outside the page root')
      await publishFile(directory, name, source)
    }
    const files = new Set(
      await glob('**/*', {
        cwd: directory,
        dot: true,
        followSymbolicLinks: false,
      }),
    )
    if (preview) {
      for (const page of pages) inputs.add(page.source)
      checkDevPaths(files)
      await preview.configure(groups, inputs, signal)
    } else {
      for (const group of groups) {
        signal.throwIfAborted()
        const out = await mkdtemp(join(work, 'assets-'))
        const host = await assetHost(group.name)
        await host.build(group, out)
        const emitted = new Set(
          await glob('**/*', {
            cwd: out,
            dot: true,
            followSymbolicLinks: false,
          }),
        )
        for (const entry of group.entries) {
          if (!emitted.has(outputName(entry.url)))
            throw new SourceError(
              entry.source,
              `${group.name} did not emit ${entry.url}`,
            )
        }
        for (const name of emitted) {
          signal.throwIfAborted()
          await publishFile(directory, name, join(out, name))
          files.add(name)
        }
      }
    }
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
      ...(pageKey && { pageKey }),
      pageInputs: inputs,
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

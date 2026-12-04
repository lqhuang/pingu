import type { AssetBundler, MarkupContent, PinguConfig } from './types.ts'

import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import { AssetDeclarations } from './asset-plan.ts'
import { createMarkdown } from './markdown.ts'
import { SourceError } from './paths.ts'

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function loadDefault(file: string): Promise<unknown> {
  try {
    const mod = (await import(pathToFileURL(file).href)) as {
      default?: unknown
    }
    return mod.default
  } catch (cause) {
    throw new SourceError(
      file,
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

const filename = 'pingu.config.ts'

/** Candidate configs above and including the page root, in application order. */
export function configFiles(
  root: string,
  base = join(root, filename),
): string[] {
  const sub = relative(dirname(base), root)
  if (sub === '..' || sub.startsWith('..' + sep) || isAbsolute(sub))
    throw new SourceError(
      base,
      'configuration must be at or above the page root',
    )
  const files = [base]
  let dir = dirname(base)
  for (const part of sub.split(sep).filter(Boolean)) {
    dir = join(dir, part)
    files.push(join(dir, filename))
  }
  return files
}

export async function contentScopes(
  root: string,
  base: string | undefined,
  nested: string[],
) {
  const assets = new AssetDeclarations()
  const defaults = {
    bundler: { name: 'vite' } as AssetBundler,
    formats: new Map<string, { prepare: MarkupContent; configFile: string }>(),
    markdown: createMarkdown(),
    hooks: [] as {
      file: string
      configure: NonNullable<PinguConfig['markdown']>
    }[],
  }
  const scopes = new Map<string, typeof defaults>()
  const scopeAt = (dir: string) => {
    while (!scopes.has(dir) && dirname(dir) !== dir) dir = dirname(dir)
    return scopes.get(dir) ?? defaults
  }
  const chain = configFiles(root, base).filter(
    file => file === base || existsSync(file),
  )
  for (const file of [
    ...chain,
    ...nested.sort((a, b) => a.length - b.length),
  ]) {
    const value = await loadDefault(file)
    if (!record(value))
      throw new SourceError(file, 'expected a default config object')
    const declared = value['formats'] ?? {}
    if (!record(declared))
      throw new SourceError(
        file,
        'expected formats to map extensions to functions',
      )
    const parent = scopeAt(dirname(dirname(file)))
    const formats = new Map(parent.formats)
    for (const [ext, prepare] of Object.entries(declared)) {
      if (
        !/^\.[a-z0-9]+$/i.test(ext) ||
        ['.mdx', '.html', '.jsx', '.tsx', '.ts', '.js'].includes(ext) ||
        typeof prepare !== 'function'
      )
        throw new SourceError(file, `invalid custom format: ${ext}`)
      formats.set(ext, { prepare: prepare as MarkupContent, configFile: file })
    }
    let { markdown, hooks } = parent
    const configure = value['markdown']
    if (configure !== undefined) {
      if (typeof configure !== 'function')
        throw new SourceError(
          file,
          'expected markdown to configure a markdown-it instance',
        )
      hooks = [
        ...hooks,
        { file, configure: configure as NonNullable<PinguConfig['markdown']> },
      ]
      markdown = createMarkdown()
      for (const hook of hooks) {
        try {
          hook.configure(markdown)
        } catch (cause) {
          throw new SourceError(
            hook.file,
            cause instanceof Error ? cause.message : String(cause),
          )
        }
      }
    }
    const bundler = assets.add(root, file, value['assets']) ?? parent.bundler
    scopes.set(dirname(file), { formats, markdown, hooks, bundler })
  }
  return {
    assets,
    scopeFor: (file: string) => scopeAt(dirname(join(root, file))),
  }
}

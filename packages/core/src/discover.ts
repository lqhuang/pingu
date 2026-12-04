import type { Operation } from 'effection'
import type { AssetGroup } from './asset-host.ts'
import type {
  AssetsMode,
  ContentData,
  HookResult,
  PreparedContent,
  RenderPage,
  RenderPlan,
} from './types.ts'

import { readFile } from 'node:fs/promises'
import { join, posix, relative, sep } from 'node:path'

import { call, run } from 'effection'
import { glob } from 'tinyglobby'

import { contentScopes, loadDefault, record } from './content-config.ts'
import {
  contentData,
  parseBody,
  readFrontMatter,
  renderBody,
  sourceReferences,
} from './markdown.ts'
import {
  outputName,
  permalink,
  segment,
  SourceError,
  trackOutputPaths,
} from './paths.ts'

export interface DiscoveryInput {
  root: string
  single: string | undefined
  caseSensitive: boolean
  config?: string | undefined
  assetsMode: AssetsMode
}

export interface SitePlan extends RenderPlan {
  copies: Map<string, string>
  groups: AssetGroup[]
}

function invoke<T>(hook: () => HookResult<T>) {
  // call accepts all three return modes at runtime; its overloads describe them separately.
  return run(() => call(hook) as Operation<T>)
}

const privateSource = (file: string) =>
  file
    .split('/')
    .some(part =>
      ['_components', '_hooks', '_actions', '_api', '_slices'].includes(part),
    )

function sourceError(file: string, cause: unknown) {
  return cause instanceof SourceError
    ? cause
    : new SourceError(
        file,
        cause instanceof Error ? cause.message : String(cause),
      )
}

export async function discover({
  root,
  single,
  caseSensitive,
  config,
  assetsMode,
}: DiscoveryInput): Promise<SitePlan> {
  const files = new Set(
    (
      await glob('**/*', {
        cwd: root,
        followSymbolicLinks: false,
        dot: false,
        ignore: ['**/node_modules/**', '**/dist/**'],
      })
    ).sort(),
  )
  const nested = single
    ? []
    : [...files].filter(
        file =>
          file.endsWith('/pingu.config.ts') &&
          !file.startsWith('public/') &&
          !privateSource(file),
      )
  const { scopeFor, assets } = await contentScopes(
    root,
    config,
    nested.map(file => join(root, file)),
  )
  if (assetsMode === 'direct') {
    for (const dir of assets.directories) {
      for (const path of await glob('**/*', {
        cwd: join(root, dir),
        dot: true,
        followSymbolicLinks: false,
        ignore: [
          '**/.git/**',
          '**/node_modules/**',
          ...(!dir ? ['dist/**'] : []),
          '**/.pingu-build-*/**',
        ],
      }))
        files.add(posix.join(dir, path))
    }
  }
  const claim = trackOutputPaths(caseSensitive)
  const urls = new Map<string, string>()
  const groups = assets.plan(
    root,
    assetsMode,
    scopeFor,
    files,
    urls,
    assetsMode === 'direct' ? trackOutputPaths(caseSensitive) : claim,
  )
  const copies = new Map<string, string>()
  const segments = new Map<string, string>()
  const layouts = new Map<string, string>()
  const sources: string[] = []
  let rootComponent: string | undefined

  function copy(name: string, file: string) {
    claim(name, file)
    copies.set(name, join(root, file))
  }

  for (const file of files) {
    const dir = posix.dirname(file)
    const base = posix.basename(file)
    if (file.startsWith('public/')) {
      const name = file.slice('public/'.length)
      copy(name, file)
      urls.set(file, '/' + name.split('/').map(encodeURIComponent).join('/'))
    } else if (assets.contains(file) || assets.entries.has(file)) {
      if (assetsMode === 'direct') {
        copy(file, file)
        urls.set(file, '/' + file.split('/').map(encodeURIComponent).join('/'))
      }
    } else if (single && dir !== '.') {
      // A nested site's configuration does not apply to a single file at this root.
      continue
    } else if (privateSource(file) || join(root, file) === config) {
      continue
    } else if (base === '_meta.ts' || base === '_meta.js') {
      if (
        files.has(posix.join(dir, '_meta.ts')) &&
        files.has(posix.join(dir, '_meta.js'))
      ) {
        throw new SourceError(
          dir,
          'both _meta.ts and _meta.js exist; keep only one',
        )
      }
      const config = await loadDefault(join(root, file))
      if (!record(config))
        throw new SourceError(
          file,
          'expected a default directory config object',
        )
      segments.set(dir, segment(config['segment'], file))
    } else if (/^_layout\.[jt]sx$/.test(base)) {
      const other = layouts.get(dir)
      if (other) throw new SourceError(file, `conflicts with layout ${other}`)
      layouts.set(dir, join(root, file))
    } else if (/^_root\.[jt]sx$/.test(base)) {
      if (dir !== '.' || rootComponent)
        throw new SourceError(
          file,
          'only one _root is allowed, at the CLI page root',
        )
      rootComponent = join(root, file)
    } else if (!single || file === single) {
      const ext = posix.extname(file)
      if (
        ['.md', '.mdx'].includes(ext) ||
        (!single && ['.html', '.jsx', '.tsx'].includes(ext)) ||
        scopeFor(file).formats.has(ext)
      )
        sources.push(file)
    }
  }
  if (!sources.length && (single || (!copies.size && !groups.length)))
    throw new SourceError(single ?? root, 'no publishable content found')

  const pages: RenderPage[] = []
  const entries: SitePlan['entries'] = []
  const bodies = new Map<string, ReturnType<typeof parseBody>>()
  const prepared = new Map<string, PreparedContent>()
  const generated = new Map<string, string>()
  for (const file of sources) {
    try {
      const parts = file.split('/').slice(0, -1)
      const base = posix.basename(file)
      const ext = posix.extname(base)
      const stem = posix.basename(base, ext)
      const directories = parts.map((_, i) => parts.slice(0, i + 1).join('/'))
      const route = directories.map(
        dir => segments.get(dir) ?? segment(posix.basename(dir), file),
      )
      const scope = scopeFor(file)
      const processor = scope.formats.get(ext)
      let data: ContentData = {}
      let heading: string | undefined
      const content = ext === '.md' || ext === '.mdx' || !!processor
      if (content) {
        const text = await readFile(join(root, file), 'utf8')
        if (processor) {
          const result = await invoke(() =>
            processor.prepare({ text, file, configFile: processor.configFile }),
          )
          if (!record(result) || typeof result.render !== 'function')
            throw new Error('prepare must return a render function')
          if (
            result.heading !== undefined &&
            typeof result.heading !== 'string'
          )
            throw new Error('expected a static heading string')
          data = contentData(result.data ?? {}, file)
          heading = result.heading
          prepared.set(file, result)
        } else {
          const source = readFrontMatter(text, file)
          data = source.data
          if (ext === '.mdx') {
            if (data.title === undefined)
              heading = (await import('./mdx.ts')).mdxTitle(
                source.markdown,
                file,
              )
          } else {
            const parsed = parseBody(scope.markdown, source.markdown)
            bodies.set(file, parsed)
            heading = parsed.title
          }
        }
      }
      if (ext === '.html') route.push(segment(base, file))
      else if (stem !== 'index') route.push(segment(stem, file))
      const url = single
        ? '/'
        : data.permalink !== undefined
          ? permalink(data.permalink, file)
          : '/' + route.join('/') + (route.length && ext !== '.html' ? '/' : '')
      urls.set(file, url)
      if (ext === '.html') {
        copy(outputName(url), file)
        continue
      }
      claim(outputName(url), file)
      const entry = Object.freeze({
        url,
        title: data.title ?? heading ?? stem,
        tags: Object.freeze([...(data.tags ?? [])]),
        ...(data.date !== undefined && { date: data.date }),
      })
      if (content) entries.push(entry)
      pages.push({
        entry,
        source: join(root, file),
        layouts: ['.', ...directories].flatMap(dir => layouts.get(dir) ?? []),
      })
    } catch (cause) {
      throw sourceError(file, cause)
    }
  }

  const assetFiles = [...files].filter(
    file =>
      !assets.contains(file) &&
      !/\.(?:[mc]?[jt]sx?|mdx?|html)$/i.test(file) &&
      join(root, file) !== config &&
      !scopeFor(file).formats.has(posix.extname(file)),
  )
  const resolve = sourceReferences(new Set(assetFiles), urls, copy)
  Object.freeze(entries)
  for (const page of pages) {
    const file = relative(root, page.source).split(sep).join('/')
    const resolveReference = (ref: string) => resolve(file, ref)
    try {
      let body = bodies.get(file)
      const content = prepared.get(file)
      if (content) {
        const result = await invoke(() =>
          content.render({ page: page.entry, entries, resolveReference }),
        )
        if (
          record(result) &&
          typeof result.markdown === 'string' &&
          !('mdx' in result)
        )
          body = parseBody(scopeFor(file).markdown, result.markdown)
        else if (
          record(result) &&
          typeof result.mdx === 'string' &&
          !('markdown' in result)
        )
          generated.set(page.source.split(sep).join('/'), result.mdx)
        else
          throw new Error(
            'render must return exactly one markdown or mdx string',
          )
      }
      if (body) page.html = renderBody(body, resolveReference)
    } catch (cause) {
      throw sourceError(file, cause)
    }
  }
  const hasMdx =
    generated.size > 0 ||
    [...files].some(file => file.endsWith('.mdx') && !assets.contains(file))
  return {
    pages,
    entries,
    copies,
    groups,
    ...(rootComponent && { rootComponent }),
    ...(hasMdx && {
      mdx: {
        root,
        assetFiles,
        urls: [...urls],
        generated: Object.fromEntries(generated),
        caseSensitive,
      },
    }),
  }
}

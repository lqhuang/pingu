import { readFile } from 'node:fs/promises'
import { join, posix, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { glob } from 'tinyglobby'
import {
  contentData,
  frontMatter,
  parseBody,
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
import type {
  ContentData,
  PinguConfig,
  RenderPage,
  RenderPlan,
} from './types.ts'

export interface DiscoveryInput {
  root: string
  single: string | undefined
  caseSensitive: boolean
}

export interface SitePlan extends RenderPlan {
  copies: Map<string, string>
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function loadDefault(file: string): Promise<unknown> {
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

function formatsFrom(value: unknown): NonNullable<PinguConfig['formats']> {
  if (!record(value))
    throw new SourceError('pingu.config.ts', 'expected a default config object')
  const formats = value['formats'] ?? {}
  if (!record(formats))
    throw new SourceError(
      'pingu.config.ts',
      'expected formats to map extensions to functions',
    )
  for (const [ext, format] of Object.entries(formats)) {
    if (
      !/^\.[a-z0-9]+$/i.test(ext) ||
      ['.md', '.mdx', '.html', '.jsx', '.tsx', '.ts', '.js'].includes(ext) ||
      typeof format !== 'function'
    ) {
      throw new SourceError('pingu.config.ts', `invalid custom format: ${ext}`)
    }
  }
  return formats as NonNullable<PinguConfig['formats']>
}

export async function discover({
  root,
  single,
  caseSensitive,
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
  const formats = files.has('pingu.config.ts')
    ? formatsFrom(await loadDefault(join(root, 'pingu.config.ts')))
    : {}
  const claim = trackOutputPaths(caseSensitive)
  const urls = new Map<string, string>()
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
    } else if (single && dir !== '.') {
      // A nested site's configuration does not apply to a single file at this root.
      continue
    } else if (
      file
        .split('/')
        .some((part) =>
          ['_components', '_hooks', '_actions', '_api', '_slices'].includes(
            part,
          ),
        )
    ) {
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
        ['.md', '.mdx', '.html', '.jsx', '.tsx'].includes(ext) ||
        Object.hasOwn(formats, ext)
      )
        sources.push(file)
    }
  }
  if (!sources.length)
    throw new SourceError(single ?? root, 'no content pages found')

  const pages: RenderPage[] = []
  const entries: SitePlan['entries'] = []
  const bodies = new Map<string, ReturnType<typeof parseBody>>()
  const generated = new Map<string, string>()
  for (const file of sources) {
    try {
      const parts = file.split('/').slice(0, -1)
      const base = posix.basename(file)
      const ext = posix.extname(base)
      const stem = posix.basename(base, ext)
      const directories = parts.map((_, i) => parts.slice(0, i + 1).join('/'))
      const route = directories.map(
        (dir) => segments.get(dir) ?? segment(posix.basename(dir), file),
      )
      const processor = formats[ext]
      let data: ContentData = {}
      let heading: string | undefined
      const content = ext === '.md' || ext === '.mdx' || !!processor
      if (content) {
        const text = await readFile(join(root, file), 'utf8')
        const result = processor ? processor(text, file) : frontMatter(text)
        data = contentData(result.data ?? {}, file)
        const body = 'mdx' in result ? result.mdx : result.markdown
        if (
          typeof body !== 'string' ||
          ('mdx' in result && 'markdown' in result)
        )
          throw new Error(
            'format must return exactly one markdown or mdx string',
          )
        if (ext === '.mdx' || 'mdx' in result) {
          if (processor)
            generated.set(join(root, file).split(sep).join('/'), body)
          if (data.title === undefined)
            heading = (await import('./mdx.ts')).mdxTitle(body, file)
        } else {
          const parsed = parseBody(body)
          bodies.set(file, parsed)
          heading = parsed.title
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
      const entry = {
        url,
        title: data.title ?? heading ?? stem,
        tags: data.tags ?? [],
        ...(data.date !== undefined && { date: data.date }),
      }
      if (content) entries.push(entry)
      pages.push({
        entry,
        source: join(root, file),
        layouts: ['.', ...directories].flatMap((dir) => layouts.get(dir) ?? []),
      })
    } catch (cause) {
      if (cause instanceof SourceError) throw cause
      throw new SourceError(
        file,
        cause instanceof Error ? cause.message : String(cause),
      )
    }
  }

  const assetFiles = [...files].filter(
    (file) =>
      !/\.(?:[mc]?[jt]sx?|mdx?|html)$/i.test(file) &&
      !Object.hasOwn(formats, posix.extname(file)),
  )
  const resolve = sourceReferences(new Set(assetFiles), urls, copy)
  for (const page of pages) {
    const file = relative(root, page.source).split(sep).join('/')
    const body = bodies.get(file)
    if (body) page.html = renderBody(body.tokens, (ref) => resolve(file, ref))
  }
  const hasMdx =
    generated.size > 0 || [...files].some((file) => file.endsWith('.mdx'))
  return {
    pages,
    entries,
    copies,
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

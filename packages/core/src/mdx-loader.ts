import type { LoadHook, ResolveHook } from 'node:module'
import type { Root } from 'mdast'
import type { NativeMdxModule } from './mdx.ts'

import { readFileSync } from 'node:fs'
import { extname, resolve as resolvePath } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createLoader } from '@mdx-js/node-loader'
import rehypeSlug from 'rehype-slug'

import { frontMatter } from './markdown.ts'
import { bindMdxImports, mdxLinks, parseMdx } from './mdx.ts'

const manifest = pathToFileURL(resolvePath('dist/server/mdx-modules.json'))
let modules: Map<string, NativeMdxModule> | undefined

export const resolve: ResolveHook = (spec, context, next) => {
  if (spec.startsWith('pingu-mdx:')) {
    modules ??= new Map(
      Object.entries(
        JSON.parse(readFileSync(manifest, 'utf8')) as Record<
          string,
          NativeMdxModule
        >,
      ),
    )
    return { url: spec.slice('pingu-mdx:'.length), shortCircuit: true }
  }
  const chunk =
    context.parentURL && modules?.get(context.parentURL)?.imports[spec]
  if (typeof chunk === 'string' && chunk)
    return { url: new URL(chunk, manifest).href, shortCircuit: true }
  return next(spec, context)
}

export const load: LoadHook = (url, context, next) => {
  const mod = modules?.get(url)
  if (!mod) return next(url, context)
  const path = fileURLToPath(url)
  return createLoader({
    format: 'mdx',
    mdxExtensions: [extname(path)],
    remarkPlugins: [
      function () {
        this.parser = source =>
          parseMdx(mod.generated ?? frontMatter(source).markdown, path)
        return (tree: Root) => {
          bindMdxImports(tree)
          mdxLinks(tree, ref => mod.links[ref] ?? ref)
        }
      },
    ],
    rehypePlugins: [rehypeSlug],
  }).load(url, context, next)
}

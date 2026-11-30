import type { VitePlugin } from 'waku/config'
import type { NativeMdxModule } from './mdx.ts'
import type { MdxSite } from './types.ts'

import { readFile } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import { frontMatter, sourceReferences } from './markdown.ts'
import { bindMdxImports, mdxLinks, parseMdx } from './mdx.ts'
import { outputName, SourceError, trackOutputPaths } from './paths.ts'

const formatPrefix = '\0pingu:format:'

/** Node renders the MDX module. Waku must still see its imports to build client references. */
export function mdxBuild(site: MdxSite): VitePlugin {
  const modules = new Map<string, NativeMdxModule>()
  const facades = new Map<
    string,
    { code: string; importer: string; ref: string }
  >()
  const assets = new Map<string, string>()
  const claim = trackOutputPaths(site.caseSensitive)
  for (const [file, url] of site.urls) claim(outputName(url), file)
  const rewrite = sourceReferences(
    new Set(site.assetFiles),
    new Map(site.urls),
    (name, file) => {
      claim(name, file)
      assets.set(name, file)
    },
  )
  return {
    name: 'pingu:node-mdx',
    enforce: 'pre',
    applyToEnvironment: env => env.name === 'rsc',
    buildStart() {
      facades.clear()
      modules.clear()
    },
    async resolveId(id, importer) {
      if (id.startsWith('pingu-mdx:')) return { id, external: true }
      if (facades.has(id)) return id
      // Keep Vite's JSON, CSS and asset transforms off a generated MDX page.
      if (Object.hasOwn(site.generated, id)) return formatPrefix + id + '.mdx'
      const facade = importer && facades.get(importer)
      if (facade) {
        const resolved = await this.resolve(id, facade.importer)
        if (!resolved)
          throw new SourceError(facade.importer, `cannot resolve import: ${id}`)
        return resolved
      }
      return null
    },
    async load(id) {
      const facade = facades.get(id)
      if (facade) return facade.code
      if (!id.endsWith('.mdx')) return null
      if (id.startsWith(formatPrefix))
        id = id.slice(formatPrefix.length, -'.mdx'.length)
      const file = relative(site.root, id).split(sep).join('/')
      const generated = site.generated[id]
      const body = generated ?? frontMatter(await readFile(id, 'utf8')).markdown
      const tree = parseMdx(body, id)
      const links = new Map<string, string>()
      mdxLinks(tree, ref => {
        const url = rewrite(file, ref)
        links.set(ref, url)
        return url
      })
      const imports = new Map<string, string>()
      const emit = (key: string, code: string) => {
        const entry =
          '\0pingu-mdx:' + (key === 'react/jsx-runtime' ? key : id + '#' + key)
        let dep = facades.get(entry)
        if (!dep) {
          const ref = this.emitFile({
            type: 'chunk',
            id: entry,
            name: 'mdx-import',
            preserveSignature: 'strict',
          })
          dep = { ref, code, importer: id }
          facades.set(entry, dep)
        }
        imports.set(key, dep.ref)
      }
      emit(
        'react/jsx-runtime',
        'export {Fragment, jsx, jsxs} from "react/jsx-runtime"',
      )
      bindMdxImports(tree, emit)
      const url = pathToFileURL(id).href
      modules.set(url, {
        ...(generated !== undefined && { generated }),
        links: Object.fromEntries(links),
        imports: Object.fromEntries(imports),
      })
      const native = JSON.stringify('pingu-mdx:' + url)
      return `export { default } from ${native}; export * from ${native};`
    },
    generateBundle() {
      const manifest = Object.fromEntries(
        Array.from(modules, ([url, module]) => [
          url,
          {
            ...module,
            imports: Object.fromEntries(
              Object.entries(module.imports).map(([spec, ref]) => [
                spec,
                this.getFileName(ref),
              ]),
            ),
          },
        ]),
      )
      this.emitFile({
        type: 'asset',
        fileName: 'mdx-modules.json',
        source: JSON.stringify(manifest),
      })
      this.emitFile({
        type: 'asset',
        fileName: 'mdx-assets.json',
        source: JSON.stringify([...assets]),
      })
    },
  }
}

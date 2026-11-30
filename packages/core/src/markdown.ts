import type { Token } from 'markdown-it'
import type { ContentData } from './types.ts'

import { posix } from 'node:path'

import { compile } from 'ata-validator'
import MarkdownIt from 'markdown-it'
import anchor from 'markdown-it-anchor'
import { parse } from 'yaml'

import { SourceError } from './paths.ts'

const md = new MarkdownIt().use(anchor)
const checkData = compile<ContentData>({
  type: 'object',
  properties: {
    title: { type: 'string' },
    date: { type: 'string' },
    tags: { type: 'array', items: { type: 'string' } },
    permalink: { type: 'string' },
  },
})

export function frontMatter(text: string) {
  if (!/^---[\t ]*\r?\n/.test(text)) return { markdown: text }
  const match = /^---[\t ]*\r?\n([\s\S]*?)^---[\t ]*(?:\r?\n|$)/m.exec(text)
  if (!match) throw new Error('unclosed YAML front matter')
  const data: unknown = parse(match[1] ?? '')
  // Keep source line numbers in MDX compiler diagnostics and Node stack traces.
  return {
    markdown: match[0].replace(/[^\r\n]/g, '') + text.slice(match[0].length),
    data: data ?? {},
  }
}

export function contentData(value: unknown, source: string) {
  const result = checkData(value)
  if (!result.valid)
    throw new SourceError(
      source,
      `invalid page metadata: ${JSON.stringify(result.errors)}`,
    )
  return result.data
}

export function parseBody(markdown: string) {
  const tokens = md.parse(markdown, {})
  const heading = tokens.findIndex(
    t => t.type === 'heading_open' && t.tag === 'h1',
  )
  return {
    tokens,
    title: heading < 0 ? undefined : tokens[heading + 1]?.content,
  }
}

export function sourceReferences(
  assetFiles: Set<string>,
  urls: Map<string, string>,
  copy: (name: string, source: string) => void,
) {
  return (from: string, ref: string) => {
    if (!ref || /^(?:[a-z][\w+.-]*:|[/?#])/i.test(ref)) return ref
    const suffix = ref.search(/[?#]/)
    let path: string
    try {
      path = decodeURIComponent(suffix < 0 ? ref : ref.slice(0, suffix))
    } catch {
      throw new SourceError(from, `invalid reference: ${ref}`)
    }
    if (path.startsWith('/')) return ref
    const target = posix.normalize(posix.join(posix.dirname(from), path))
    let url = urls.get(target)
    if (!url) {
      if (!assetFiles.has(target))
        throw new SourceError(from, `missing or unpublished reference: ${ref}`)
      const name = `_assets/${target}`
      copy(name, target)
      url = '/' + name.split('/').map(encodeURIComponent).join('/')
      urls.set(target, url)
    }
    return url + (suffix < 0 ? '' : ref.slice(suffix))
  }
}

export function renderBody(tokens: Token[], resolve: (ref: string) => string) {
  function rewrite(token: Token) {
    const attr =
      token.type === 'link_open'
        ? 'href'
        : token.type === 'image'
          ? 'src'
          : undefined
    const ref = attr && token.attrGet(attr)
    if (attr && typeof ref === 'string') token.attrSet(attr, resolve(ref))
    token.children?.forEach(rewrite)
  }
  tokens.forEach(rewrite)
  return md.renderer.render(tokens, md.options, {})
}

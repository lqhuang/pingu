import { posix } from 'node:path'
import { compile } from 'ata-validator'
import MarkdownIt from 'markdown-it'
import type { Token } from 'markdown-it'
import anchor from 'markdown-it-anchor'
import { parse } from 'yaml'
import { SourceError } from './paths.ts'
import type { ContentData } from './types.ts'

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
  return { markdown: text.slice(match[0].length), data: data ?? {} }
}

export function contentData(value: unknown, source: string) {
  const result = checkData(value)
  if (!result.valid)
    throw new SourceError(source, `invalid page metadata: ${JSON.stringify(result.errors)}`)
  return result.data
}

export function parseBody(markdown: string) {
  const tokens = md.parse(markdown, {})
  const heading = tokens.findIndex((t) => t.type === 'heading_open' && t.tag === 'h1')
  return { tokens, title: heading < 0 ? undefined : tokens[heading + 1]?.content }
}

export function renderBody(
  tokens: Token[],
  from: string,
  urls: Map<string, string>,
  asset: (source: string) => string,
) {
  function rewrite(token: Token) {
    const attr = token.type === 'link_open' ? 'href' : token.type === 'image' ? 'src' : undefined
    const ref = attr && token.attrGet(attr)
    if (attr && typeof ref === 'string' && ref && !/^(?:[a-z][\w+.-]*:|\/\/|[?#])/i.test(ref)) {
      const suffix = ref.search(/[?#]/)
      const path = decodeURIComponent(suffix < 0 ? ref : ref.slice(0, suffix))
      // Absolute links name published URLs. Relative links name source files.
      if (!path.startsWith('/')) {
        const target = posix.normalize(posix.join(posix.dirname(from), path))
        const url = urls.get(target) ?? asset(target)
        token.attrSet(attr, url + (suffix < 0 ? '' : ref.slice(suffix)))
      }
    }
    token.children?.forEach(rewrite)
  }
  tokens.forEach(rewrite)
  return md.renderer.render(tokens, md.options, {})
}

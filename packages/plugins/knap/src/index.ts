import type { TemplateVariables } from 'knap'

import { defineMarkupContent, readFrontMatter } from '@pingu/core'
import { createEngine, parse, standardFilters } from 'knap'
import MarkdownIt from 'markdown-it'

const engine = createEngine({ filters: standardFilters })
const headings = new MarkdownIt()

function staticHeading(body: string) {
  // Only unconditional text can contribute a title. Keep a marker where an
  // expression or control block would otherwise complete a partial heading.
  const literal = parse(body)
    .ast.map(node => (node.type === 'text' ? node.value : '{{…}}'))
    .join('')
  const tokens = headings.parse(literal, {})
  for (const [i, token] of tokens.entries()) {
    const title = tokens[i + 1]?.content
    if (
      token.type === 'heading_open' &&
      token.tag === 'h1' &&
      title &&
      !title.includes('{{…}}')
    )
      return title
  }
  return undefined
}

export function knap({ variables }: { variables?: TemplateVariables } = {}) {
  return defineMarkupContent(({ text, file }) => {
    const { markdown, data } = readFrontMatter(text, file)
    return {
      data,
      heading: data.title === undefined ? staticHeading(markdown) : undefined,
      async render({ page, entries }) {
        return {
          markdown: await engine.renderOrThrow(markdown, {
            variables: { ...variables, page, entries },
          }),
        }
      },
    }
  })
}

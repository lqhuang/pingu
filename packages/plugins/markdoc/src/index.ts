import type { Config, Node, Schema } from '@markdoc/markdoc'

import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import Markdoc from '@markdoc/markdoc'
import { defineMarkupContent, readFrontMatter } from '@pingu/core'

const renderer = fileURLToPath(
  import.meta.resolve('@markdoc/markdoc/dist/react.js'),
)

function staticHeading(doc: Node) {
  for (const heading of doc.children) {
    if (heading.type !== 'heading' || heading.attributes['level'] !== 1)
      continue
    let title = ''
    for (const node of heading.walk()) {
      if (node.type === 'tag') {
        title = ''
        break
      }
      if (node.type === 'text' || node.type === 'code') {
        const text: unknown = node.attributes['content']
        if (typeof text !== 'string') {
          title = ''
          break
        }
        title += text
      }
    }
    if (title.trim()) return title.trim()
  }
  return undefined
}

function referenceNode(
  type: 'link' | 'image',
  resolveReference: (ref: string) => string,
): Schema {
  const schema = Markdoc.nodes[type]
  const attr = type === 'link' ? 'href' : 'src'
  return {
    ...schema,
    transform(node, config) {
      const attrs = node.transformAttributes(config)
      const ref: unknown = attrs[attr]
      if (typeof ref === 'string') attrs[attr] = resolveReference(ref)
      return new Markdoc.Tag(
        schema.render,
        attrs,
        node.transformChildren(config),
      )
    },
  }
}

export function markdoc({
  components,
  ...options
}: Pick<Config, 'tags' | 'variables'> & { components?: string } = {}) {
  return defineMarkupContent(({ text, file, configFile }) => {
    const { markdown, data } = readFrontMatter(text, file)
    const doc = Markdoc.parse(markdown, file)
    const componentImport =
      components === undefined
        ? ''
        : `import * as components from ${JSON.stringify(resolve(dirname(configFile), components))}\n`
    return {
      data,
      heading: data.title === undefined ? staticHeading(doc) : undefined,
      async render({ page, entries, resolveReference }) {
        const config: Config = {
          ...options,
          variables: { ...options.variables, page, entries },
          nodes: {
            link: referenceNode('link', resolveReference),
            image: referenceNode('image', resolveReference),
          },
        }
        const diagnostics = await Promise.resolve(Markdoc.validate(doc, config))
        const invalid = diagnostics.find(
          ({ error }) => error.level === 'error' || error.level === 'critical',
        )
        if (invalid)
          throw new Error(
            `line ${(invalid.lines[0] ?? 0) + 1}: ${invalid.error.message}`,
          )
        const tree = await Promise.resolve(Markdoc.transform(doc, config))
        // Real module imports keep the site's 'use client' boundaries visible to Waku.
        return {
          mdx: `import * as React from 'react'\nimport render from ${JSON.stringify(renderer)}\n${componentImport}\n{render(${JSON.stringify(tree)}, React${components === undefined ? '' : ', {components}'})}`,
        }
      },
    }
  })
}

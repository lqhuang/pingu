import { isBuiltin } from 'node:module'
import { createProcessor } from '@mdx-js/mdx'
import { generate } from 'astring'
import type { Nodes, Root } from 'mdast'
import { toString } from 'mdast-util-to-string'
import remarkGfm from 'remark-gfm'
import { CONTINUE, EXIT, visit } from 'unist-util-visit'

const parser = createProcessor({ remarkPlugins: [remarkGfm] })

export function parseMdx(body: string, path: string) {
  return parser.parse({ value: body, path })
}

export function mdxTitle(body: string, path: string) {
  function isStatic(node: Nodes): boolean {
    return (
      !node.type.startsWith('mdx') &&
      (!('children' in node) || node.children.every(isStatic))
    )
  }
  let title: string | undefined
  visit(parseMdx(body, path), 'heading', (node) => {
    if (node.depth === 1 && isStatic(node)) {
      const text = toString(node)
      if (text) {
        title = text
        return EXIT
      }
    }
    return CONTINUE
  })
  return title
}

export function mdxLinks(tree: Root, resolve: (ref: string) => string) {
  visit(tree, (node) => {
    if (
      node.type === 'link' ||
      node.type === 'image' ||
      node.type === 'definition'
    )
      node.url = resolve(node.url)
  })
}

// Let Waku evaluate the author's import clause, including CommonJS interop and
// 'use client'. Native MDX imports those same live bindings by their local names.
export function bindMdxImports(
  tree: Root,
  emit?: (key: string, code: string) => void,
) {
  let index = 0
  for (const node of tree.children) {
    if (node.type !== 'mdxjsEsm' || !node.data?.estree) continue
    const statements = node.data.estree.body
    for (const [i, stmt] of statements.entries()) {
      if (
        !('source' in stmt) ||
        typeof stmt.source?.value !== 'string' ||
        isBuiltin(stmt.source.value)
      )
        continue
      const key = `pingu:import/${index++}`
      if (emit) {
        const locals =
          stmt.type === 'ImportDeclaration'
            ? stmt.specifiers.map((s) => s.local.name)
            : []
        emit(
          key,
          generate(stmt) +
            (locals.length ? `\nexport {${locals.join(',')}};` : ''),
        )
      }
      stmt.source = { type: 'Literal', value: key }
      stmt.attributes = []
      if (stmt.type === 'ImportDeclaration') {
        stmt.specifiers = stmt.specifiers.map(({ local }) => ({
          type: 'ImportSpecifier',
          imported: local,
          local,
        }))
      } else if (stmt.type === 'ExportNamedDeclaration') {
        for (const spec of stmt.specifiers) spec.local = spec.exported
      } else if (stmt.exported) {
        statements[i] = {
          type: 'ExportNamedDeclaration',
          source: stmt.source,
          attributes: [],
          specifiers: [
            {
              type: 'ExportSpecifier',
              local: stmt.exported,
              exported: stmt.exported,
            },
          ],
        }
      }
    }
  }
}

export interface NativeMdxModule {
  generated?: string
  links: Record<string, string>
  imports: Record<string, string>
}

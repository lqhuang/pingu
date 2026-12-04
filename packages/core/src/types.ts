import type { Operation } from 'effection'
import type { MarkdownIt } from 'markdown-it'

export interface ContentEntry {
  readonly url: string
  readonly title: string
  readonly tags: readonly string[]
  readonly date?: string
}

export interface PageProps {
  readonly page: ContentEntry
  readonly entries: readonly ContentEntry[]
}

export interface ContentData {
  title?: string
  date?: string
  tags?: string[]
  permalink?: string
}

export type HookResult<T> = T | PromiseLike<T> | Operation<T>

export interface RenderContext extends PageProps {
  resolveReference: (ref: string) => string
}

export interface PreparedContent {
  data?: ContentData
  heading?: string | undefined
  render(
    context: RenderContext,
  ): HookResult<
    { markdown: string; mdx?: never } | { mdx: string; markdown?: never }
  >
}

export type MarkupContent = (source: {
  text: string
  file: string
  configFile: string
}) => HookResult<PreparedContent>

export function defineMarkupContent(prepare: MarkupContent): MarkupContent {
  return prepare
}

export type AssetsMode = 'direct' | 'bundle'

export interface AssetBundler {
  name: 'vite' | 'webpack' | 'parcel'
  config?: string
}

export interface PinguConfig {
  formats?: Record<string, MarkupContent>
  markdown?(md: MarkdownIt): void
  assets?: {
    directories?: string[]
    entries?: Record<string, string>
    bundler?: AssetBundler
  }
}

export interface RenderPage {
  source: string
  entry: ContentEntry
  layouts: string[]
  html?: string
}

export interface RenderPlan {
  pages: RenderPage[]
  entries: ContentEntry[]
  rootComponent?: string
  mdx?: MdxSite
}

export interface MdxSite {
  root: string
  assetFiles: string[]
  urls: [string, string][]
  generated: Record<string, string>
  caseSensitive: boolean
}

export interface ContentEntry {
  url: string
  title: string
  tags: string[]
  date?: string
}

export interface PageProps {
  page: ContentEntry
  entries: ContentEntry[]
}

export interface ContentData {
  title?: string
  date?: string
  tags?: string[]
  permalink?: string
}

export interface PinguConfig {
  formats?: Record<
    string,
    (
      text: string,
      file: string,
    ) => (
      | { markdown: string; mdx?: never }
      | { mdx: string; markdown?: never }
    ) & {
      data?: ContentData
    }
  >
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

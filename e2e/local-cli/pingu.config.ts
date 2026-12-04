import { defineMarkupContent } from '@pingu/core'

export default {
  formats: {
    '.note': defineMarkupContent(async ({ text }) => ({
      heading: text.trim(),
      data: { tags: ['release'], date: '2024-10-01' },
      render: async ({ resolveReference }) => ({
        markdown: `# ${text.trim()}\n\nSee ${resolveReference('../next.md')}`,
      }),
    })),
  },
}

export default {
  formats: {
    '.json': ({ text }: { text: string }) => {
      const { heading, body }: { heading: string; body: string[] } =
        JSON.parse(text)
      return { heading, render: () => ({ mdx: body.join('\n') }) }
    },
  },
}

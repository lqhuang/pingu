# Monorepo of Pingu

## What is Pingu and why it exists

I love 11ty's core principles and idea of simplicity and flexibility as a static site generator (SSG). The only one pitty and limitation I don't want to learn one or two new templating languages anymore (like Liquid or Nunjucks, though I'm quite familiar with Jinja 2 already).

Another motivation is React SSR and waku. Many people dislike server side features newly introduced in React. But I still find them valuable in many scenarios. Especially when waku comes into a server-side first React framework, it's Slice features bring many imagine possibilities for building web applications.

I'm trying to combine them into one project that leverages the power of both 11ty's simplicity and React's dynamic capabilities.

So what Pingu aims to be

- The same parts as 11ty
  - takes a directory of content (Markdown, HTML, or any custom file type) and quickly builds it into a fast website.
  - stable, secure, and privacy-focused: giving you full control of the output.
- The parts that differentiate it from 11ty
  - JSX (JavaScript) as the official templating language.
    - You know JavaScript, you know the templates.
    - Enormous ecosystem of React community and libraries.
  - Type safe and fully compatible with TypeScript.
  - Modernized toolchains
    - Adapt the latest nodejs and TypeScript features.
    - For example nodejs already supports run `.ts` files directly without additional transpilation.

## Goals

### More markup languages support, less template languages.

We aim to naively support a wide range of markup languages or interpretable data by default. But only provide limited support for template languages (like we will officially support JSX and MDX).

That doesn't mean we ignore template languages entirely. We support them by external plugins or integrations, allowing users to extend Pingu's capabilities as needed. In this way, we try to make core of Pingu as small and minimal as possible (Yeah, simplicity, they call it).

> [!NOTE]
>
> What's the difference between markup languages and template languages? Markup languages define the structure and presentation of content (like HTML or Markdown), while template languages are used to generate dynamic content (like JSX or Liquid).
>
> The most easy recognizable difference is that markup languages do not have control flow constructs like loops (for, while) and conditionals (if, else), while template languages do.

### Explicit and understandable compile pipeline

Pipeline in Pingu is designed to be explicit and understandable. Each stage of the pipeline is clearly defined, and plugins are used to handle specific transformations or processing tasks. This approach ensures that users can easily follow and customize the build process according to their needs.

### Capabilities to ship without React runtime in client at

SSR and Slice allow Pingu to pre-render content on the server side, reducing the need for a React runtime in the client. This approach improves performance and enables faster page loads, while still leveraging the power of React for dynamic content when necessary.`

### Incremental and resilient builds

_Build Systems a la Carte_

People will call transformers is not compiler, but in reality, they are an essential part of the build process. In the end, we've reinvented a build system. The good thing is we can learn a lot from existing build systems and improve upon them. We believe that a well designed build system will reduce how users understand and manage the complexity of their projects. The goal is also affected by how incremental and resilient the builds are, ensuring that changes are efficiently processed without unnecessary recomputation.

## Preview features

Use Node.js 26 and pnpm 12. From this checkout, run:

```sh
pnpm install --frozen-lockfile
mkdir -p my-site/posts
printf '# First post\n' > my-site/posts/hello.md
pnpm pingu dev my-site
```

Open `/posts/hello/` at the local address printed by the CLI. To preview just the article at `/`, run `pnpm pingu dev my-site/posts/hello.md`. Use `--port` to change the preview port. Press Ctrl+C to stop the server.

Run `pnpm pingu build my-site` to write `my-site/dist/`. Serve that directory with any static web server that supports `index.html`. Keep the entire directory, including Waku's assets and navigation data. Neither Pingu nor a Node.js server is required to read the published site.

For runnable sites that exercise the CLI, MDX, content plugins, and asset bundlers, see the [end-to-end fixture projects](./e2e/README.md).

The CLI searches the directory you pass, or the current directory if you omit the argument. It does not look for `src/pages`. A page at `src/pages/other.md` therefore has the URL `/src/pages/other/` unless you pass `src/pages` as the root. No Waku project or configuration is required.

### Pages, layouts, and URLs

- Write pages in Markdown, JSX, or TSX. Use `index.md` or `index.tsx` for a directory's home page. Markdown accepts YAML front matter with `title`, `date` (a string), `tags` (a list of strings), and `permalink`.
- Export a React component from `_layout.tsx` or `_layout.jsx` to wrap pages in that directory and its descendants. Render `children` inside it. A root-level `_root.tsx` or `_root.jsx` can supply the `html`, `head`, and `body` elements.
- To publish `posts/hello.md` at `/post/hello/`, put `export default { segment: 'post' }` in `posts/_meta.ts` or `posts/_meta.js`. Use only one of these files per directory. An absolute page `permalink`, such as `/archive/hello.html`, overrides the directory names.
- Link to other articles by source path, for example `[Next](./next.md#example)`. Pingu resolves the link to the final URL. Put images beside the article or put shared assets in `public/`. For example, `public/logo.svg` is available at `/logo.svg`.
- Write a complete `.html` document when you want to publish the original bytes without a layout or link changes.

### Collections and custom formats

Pages and layouts receive `page` and `entries`. Each entry describes a Markdown or custom-format page with `url`, `title`, `tags`, and an optional `date`. A list page can use this collection without importing each article:

```jsx
// index.jsx
export default function Home({ entries }) {
  return (
    <ul>
      {entries
        .filter(entry => entry.tags.includes('news'))
        .map(entry => (
          <li key={entry.url}>
            <a href={entry.url}>{entry.title}</a>
          </li>
        ))}
    </ul>
  )
}
```

Register content formats in `pingu.config.ts`. Add the packages you import to your site's dependencies. Knap produces Markdown text. Markdoc renders tags with the named React components exported by your site:

```ts
import type { PinguConfig } from '@pingu/core'

import { defineMarkupContent } from '@pingu/core'
import { knap } from '@pingu/plugin-knap'
import { markdoc } from '@pingu/plugin-markdoc'

export default {
  formats: {
    '.knap': knap({ variables: { product: 'Pingu' } }),
    '.mdoc': markdoc({
      tags: { counter: { render: 'Counter', selfClosing: true } },
      components: './_components/markdoc.ts',
    }),
    '.note': defineMarkupContent(({ text }) => ({
      data: { tags: ['news'] },
      render: () => ({ markdown: text }),
    })),
  },
  markdown(md) {
    md.set({ typographer: true })
  },
} satisfies PinguConfig
```

Each extension uses the nearest matching declaration in the source directory or its ancestors, up to the CLI root. A nested configuration can replace `.md` without changing how Pingu renders Markdown returned by Knap. The `markdown` callbacks configure `markdown-it` in order from parent to child. Markdoc and MDX do not run these callbacks.

The prepare function receives `{ text, file, configFile }`. It returns optional metadata and a static `heading`, plus a `render` function. Pingu assigns final URLs and titles before calling `render({ page, entries, resolveReference })`. Return either `{ markdown }` or `{ mdx }`. Both functions can return synchronously or asynchronously. To migrate an old handler, move `data` into the prepare result and return the body from `render`. Supply a static `heading` if the title must not fall back to the filename.

Markdoc resolves the component module relative to the configuration that registered it. For example, export `Counter` from that module and use `{% counter /%}` in an article. The component can use `'use client'`. Standard article links and images resolve relative to the source article. Custom tag attributes pass through unchanged.

Use `pingu build site/guide --config site/pingu.config.ts` to inherit configuration above the page root without publishing the rest of the site. `pingu dev site/guide/a.mdoc --config site/pingu.config.ts` previews only that file at `/`.

Run Pingu only on sites you trust. Configuration, format handlers, and JSX modules execute local code. The preview rebuilds the site on change and reloads generated pages after a successful build. If a build fails, the terminal reports the source and the previous site stays available. `build` does not replace a non-empty `dist/` from another tool.

### Independent browser assets

Declare browser scripts, stylesheets, or standalone HTML in `pingu.config.ts`. Each entry maps a public URL to a source file relative to that configuration:

```ts
// my-site/tools/pingu.config.ts
export default {
  assets: {
    directories: ['./assets'],
    entries: { '/tools/search.js': './assets/search.ts' },
  },
}
```

`pingu build my-site` compiles `search.ts` with Pingu's Vite and publishes `/tools/search.js`. Load it with `<script type="module" src="/tools/search.js"></script>` on the pages that need it. Pingu does not inject scripts or styles into pages. Waku still builds React client components. `public/` still publishes files unchanged.

To use another bundler, set `assets.bundler` in the source directory or an ancestor, for example `{ name: 'parcel', config: './.parcelrc' }`. Install `parcel` or `webpack` in the site project. For webpack development, also install `webpack-dev-server`. Pingu tests Vite 8.4.0, Parcel 2.16.4, webpack 5.113.0, and webpack-dev-server 6.1.0. A missing bundler is an error; Pingu does not fall back to Vite.

Use a single browser configuration for webpack. Its native TypeScript support strips types; configure a loader for syntax that needs code generation, such as enums. Parcel builds browser application entries: run the initialization code in the entry itself. An unused named export is not a published library API.

To share a module transform between Vite and webpack, register the corresponding unplugin adapter in each native configuration. Parcel uses its native plugins. Ordinary file entries do not need unplugin.

The native configuration path is optional and relative to the declaring configuration. A child directory can change bundlers without inheriting the old bundler's configuration. `pingu dev` starts and stops each bundler and serves the same entry URLs as `build`. Hot updates use the bundler's own client. For example, a Waku page that loads only a Vite stylesheet can fetch the updated CSS, but needs a Vite script entry on the page to apply the change without a refresh.

Use `--assets-mode=direct` to copy the declared directories instead. In the example, the only address for the script is then `/tools/assets/search.ts`. Its bytes do not change. Every entry must be inside a declared directory in this mode. Markdown links to entry source files follow the selected mode. In bundle mode, use `public/` for images that need a fixed URL outside the module graph.

## Credit

This project is inspired by and built upon the work of the open-source community. Special thanks to all contributors and maintainers of the libraries and tools used in this monorepo.

Pingu cannot exist without these pioneer projects:

- [buildawesome](https://github.com/11ty/buildawesome)
  - 🫡 well known as 11ty or Eleventy previously
- [Waku](https://github.com/wakujs/waku/)
- [devjar](https://github.com/huozhi/devjar)
- [staticalize](https://github.com/thefrontside/staticalize)

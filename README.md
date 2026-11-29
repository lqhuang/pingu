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

## Credit

This project is inspired by and built upon the work of the open-source community. Special thanks to all contributors and maintainers of the libraries and tools used in this monorepo.

Pingu cannot exist without these pioneer projects:

- [buildawesome](https://github.com/11ty/buildawesome)
  - 🫡 well known as 11ty or Eleventy previously
- [Waku](https://github.com/wakujs/waku/)
- [devjar](https://github.com/huozhi/devjar)
- [staticalize](https://github.com/thefrontside/staticalize)

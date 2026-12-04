import type { Config } from 'waku/config'
import type { RenderPlan } from './types.ts'

import { spawn } from 'node:child_process'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { outputName, permalink } from './paths.ts'

const frameworkPackages = [
  'waku',
  'react',
  'react-dom',
  'react-server-dom-webpack',
]

function serverEntry(plan: RenderPlan): string {
  const modules = new Map<string, string>()
  const component = (file: string) => {
    const name = modules.get(file) ?? `Component${modules.size}`
    modules.set(file, name)
    return name
  }

  const routes = plan.pages.map(({ source, entry, layouts, html }) => {
    const url = permalink(entry.url, source)
    // Waku identifies a route without its directory slash or index.html suffix.
    const path = url.replace(/\/$/, '').replace(/\/index\.html$/, '') || '/'
    const body =
      html === undefined
        ? `<${component(source)} {...props} />`
        : `<article dangerouslySetInnerHTML={{ __html: ${JSON.stringify(html)} }} />`
    const tree = layouts.reduceRight((child, file) => {
      const Layout = component(file)
      return `<${Layout} {...props}>${child}</${Layout}>`
    }, body)
    return `[${JSON.stringify(path)}, { filename: ${JSON.stringify(outputName(url))}, render: () => {
      const props = { page: ${JSON.stringify(entry)}, entries };
      return (${tree});
    } }]`
  })
  const Root = plan.rootComponent
    ? component(plan.rootComponent)
    : 'DefaultRoot'
  const imports = Array.from(
    modules,
    ([file, name]) =>
      `import ${name} from ${JSON.stringify(file.split(sep).join('/'))};`,
  )

  return `import adapter from 'waku/adapters/node';
import { Children_UNSTABLE as Children } from 'waku/minimal/client';
import { unstable_defineRouter as defineRouter } from 'waku/router/server';
${imports.join('\n')}
const entries = ${JSON.stringify(plan.entries)};
const routes = new Map([${routes.join(',\n')}]);
const DefaultRoot = ({ children }) => (
  <html>
    <head><meta charSet="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
    <body>{children}</body>
  </html>
);
const root = { immutable: true, render: () => <${Root}><Children /></${Root}> };
const router = defineRouter({
  getBuildPaths: async () => routes.keys(),
  resolve: async (path) => {
    const page = routes.get(path);
    return page ? { elements: { root, route: { immutable: true, render: page.render } } } : null;
  },
});
// Waku emits <route>/index.html (except 404.html). Use Pingu's output filename
// without changing the route identity used by Waku's RSC payload and client.
const htmlFiles = new Map(Array.from(routes, ([path, page]) => [
  path === '/404' ? '404.html' : path + '/index.html', page.filename,
]));
export default adapter({
  ...router,
  handleBuild: (utils) => router.handleBuild({
    ...utils,
    generateFile: (name, body) => utils.generateFile(htmlFiles.get(name) ?? decodeURIComponent(name), body),
  }),
});
`
}

async function runWakuBuild(
  project: string,
  signal: AbortSignal,
  mdx: boolean,
): Promise<void> {
  signal.throwIfAborted()
  const cli = fileURLToPath(
    new URL('./cli.js', import.meta.resolve('waku/package.json')),
  )
  // @mdx-js/node-loader exposes an asynchronous Node load hook.
  const register = `import {register} from 'node:module'; register(${JSON.stringify(new URL('./mdx-loader.ts', import.meta.url).href)})`
  const preload = mdx
    ? ['--import', 'data:text/javascript,' + encodeURIComponent(register)]
    : []
  const child = spawn(
    process.execPath,
    ['--enable-source-maps', ...preload, cli, 'build'],
    {
      cwd: project,
      env: { ...process.env, NODE_ENV: 'production' },
      stdio: ['ignore', 'ignore', 'pipe'],
      signal,
      killSignal: 'SIGKILL',
    },
  )
  let diagnostic = ''
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    diagnostic = (diagnostic + chunk).slice(-65536)
  })
  let error: Error | undefined
  child.once('error', cause => {
    error = cause
  })
  // The caller may delete workDir immediately after cancellation. Wait for exit,
  // not just the AbortError emitted when Node requests termination.
  const code = await new Promise<number | null>(done =>
    child.once('close', done),
  )
  signal.throwIfAborted()
  if (error) throw error
  if (code !== 0) {
    throw new Error(
      `Waku static build failed: ${diagnostic.trim() || (child.signalCode ?? `exit ${code}`)}`,
    )
  }
}

/** Only the returned subtree is deployable. The caller owns and cleans up workDir. */
export async function renderWaku(
  plan: RenderPlan,
  workDir: string,
  signal: AbortSignal,
  trackInputs = false,
) {
  signal.throwIfAborted()
  const project = resolve(workDir, 'waku')
  const output = join(project, 'dist', 'public')
  let assets: [string, string][] = []
  const inputs = new Set<string>()
  if (!plan.pages.length) {
    await mkdir(output, { recursive: true })
    signal.throwIfAborted()
    return { directory: output, assets, inputs }
  }

  const src = join(project, 'src')
  const dependencies = join(project, 'node_modules')
  await mkdir(src, { recursive: true })
  await mkdir(dependencies)
  for (const pkg of frameworkPackages) {
    const installed = dirname(
      fileURLToPath(import.meta.resolve(`${pkg}/package.json`)),
    )
    await symlink(installed, join(dependencies, pkg), 'junction')
  }
  // External JSX resolves the same React as Waku, even in a plain content directory.
  const config: Config = {
    vite: {
      resolve: { dedupe: frameworkPackages },
      environments: {
        rsc: { build: { sourcemap: true } },
        ssr: { build: { sourcemap: true } },
      },
    },
  }
  await writeFile(
    join(project, 'package.json'),
    '{"private":true,"type":"module"}',
    { signal },
  )
  const plugin = plan.mdx
    ? `const { mdxBuild } = await import(/* @vite-ignore */ new URL(${JSON.stringify(new URL('./mdx-build.ts', import.meta.url).href)}).href);
config.vite.plugins = [mdxBuild(${JSON.stringify(plan.mdx)})];`
    : ''
  const watchFile = join(workDir, 'page-inputs.jsonl')
  const watchPlugin = trackInputs
    ? `const { pageInputs } = await import(/* @vite-ignore */ new URL(${JSON.stringify(new URL('./page-inputs.ts', import.meta.url).href)}).href);
(config.vite.plugins ??= []).push(pageInputs(${JSON.stringify(watchFile)}));`
    : ''
  await writeFile(
    join(project, 'waku.config.js'),
    `const config = ${JSON.stringify(config)};\n${plugin}\n${watchPlugin}\nexport default config;`,
    {
      signal,
    },
  )
  await writeFile(join(src, 'waku.server.tsx'), serverEntry(plan), { signal })
  await runWakuBuild(project, signal, !!plan.mdx)
  if (trackInputs) {
    for (const line of (await readFile(watchFile, 'utf8'))
      .trimEnd()
      .split('\n')) {
      for (const file of JSON.parse(line) as string[]) inputs.add(file)
    }
  }
  if (plan.mdx)
    assets = JSON.parse(
      await readFile(join(project, 'dist/server/mdx-assets.json'), 'utf8'),
    ) as [string, string][]
  return { directory: output, assets, inputs }
}

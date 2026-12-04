export default {
  assets: {
    directories: ['./browser'],
    entries: {
      '/vite/browser/app.js': './browser/app.js',
      '/vite/browser/theme.css': './browser/theme.css',
      '/tools/vite.html': './browser/tool.html',
    },
    bundler: { name: 'vite', config: './vite.config.ts' },
  },
}

export default {
  assets: {
    directories: ['./browser'],
    entries: {
      '/webpack/browser/theme.css': './browser/theme.css',
      '/tools/webpack.html': './browser/tool.html',
    },
    bundler: { name: 'webpack', config: './webpack.config.ts' },
  },
}

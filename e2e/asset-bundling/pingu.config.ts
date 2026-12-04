export default {
  assets: {
    directories: ['./shared'],
    entries: {
      '/search.js': './shared/search.ts',
      // The source is in the webpack subtree, even though the declaration is here.
      '/webpack/browser/app.js': './webpack/browser/app.js',
    },
  },
}

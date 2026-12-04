export default {
  assets: {
    directories: ['./browser'],
    entries: {
      '/parcel/browser/app.js': './browser/app.js',
      '/parcel/browser/theme.css': './browser/theme.css',
      '/tools/parcel.html': './browser/tool.html',
    },
    bundler: { name: 'parcel', config: './.parcelrc' },
  },
}

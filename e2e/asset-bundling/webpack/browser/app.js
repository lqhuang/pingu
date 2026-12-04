import { label } from '../../shared/label.js'

// Let webpack's hot runtime own the stylesheet in dev. Direct mode uses the HTML link.
if (import.meta.webpackHot) import('./theme.css')

console.info(`webpack: ${label}`)

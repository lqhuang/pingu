import { posix } from 'node:path'

export class SourceError extends Error {
  override name = 'SourceError'
  constructor(source: string, reason: string) {
    super(`${source}: ${reason}`)
  }
}

export function segment(value: unknown, source: string): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value === '.' ||
    value === '..' ||
    /[/\\?#\p{Cc}]/u.test(value)
  ) {
    throw new SourceError(source, 'expected a single, non-empty URL segment')
  }
  return encodeURIComponent(value)
}

export function permalink(value: string, source: string): string {
  if (value === '/') return value
  if (!value.startsWith('/') || /[?#]/.test(value))
    throw new SourceError(source, `invalid permalink: ${value}`)
  try {
    const parts = value
      .slice(1)
      .replace(/\/$/, '')
      .split('/')
      .map(part => segment(decodeURIComponent(part), source))
    return `/${parts.join('/')}${value.endsWith('.html') ? '' : '/'}`
  } catch {
    throw new SourceError(source, `invalid permalink: ${value}`)
  }
}

export function outputName(url: string): string {
  return (
    decodeURIComponent(url.slice(1)) + (url.endsWith('/') ? 'index.html' : '')
  )
}

// A file can also collide with a different input's parent directory.
export function trackOutputPaths(caseSensitive: boolean) {
  const files = new Map<string, string>()
  const parents = new Map<string, string>()

  return (name: string, source: string) => {
    const key = caseSensitive ? name : name.normalize('NFC').toLowerCase()
    const conflict = (other: string) => {
      throw new SourceError(source, `conflicts with ${other} at /${name}`)
    }
    const prior = files.get(key) ?? parents.get(key)
    if (prior && prior !== source) conflict(prior)
    files.set(key, source)
    for (let dir = posix.dirname(key); dir !== '.'; dir = posix.dirname(dir)) {
      const file = files.get(dir)
      if (file) conflict(file)
      parents.set(dir, source)
    }
  }
}

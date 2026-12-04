import type { PageProps } from '@pingu/core'

export default function Home({ entries }: PageProps) {
  const releases = entries
    .filter(entry => entry.tags.includes('release'))
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
  return (
    <>
      <h1>Release notes</h1>
      <nav>
        {releases.map(entry => (
          <a key={entry.url} href={entry.url}>
            {entry.title}
          </a>
        ))}
      </nav>
    </>
  )
}

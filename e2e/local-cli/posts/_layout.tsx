import type { ReactNode } from 'react'

export default function Posts({ children }: { children: ReactNode }) {
  return <section data-layout="posts">{children}</section>
}

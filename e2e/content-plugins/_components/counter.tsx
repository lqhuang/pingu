'use client'

import { useState } from 'react'

export function Counter({ href }: { href?: string }) {
  const [count, setCount] = useState(2)
  return (
    <button data-ref={href} onClick={() => setCount(n => n + 1)}>
      {count}
    </button>
  )
}

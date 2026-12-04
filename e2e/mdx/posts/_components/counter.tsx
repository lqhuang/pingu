'use client'

import { useState } from 'react'

export function Counter() {
  const [count, setCount] = useState(2)
  return (
    <button onClick={() => setCount(n => n + 1)}>{`Count: ${count}`}</button>
  )
}

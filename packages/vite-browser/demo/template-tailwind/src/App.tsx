import { useState } from 'react'

function App() {
  const [count, setCount] = useState(0)
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 text-slate-900">
      <div className="rounded-xl bg-white p-8 shadow-lg">
        <h1 className="text-3xl font-bold">React + Tailwind</h1>
        <button
          className="mt-4 rounded bg-sky-600 px-4 py-2 text-white hover:bg-sky-700"
          onClick={() => setCount(count + 1)}
        >
          Count is {count}
        </button>
      </div>
    </main>
  )
}

export default App

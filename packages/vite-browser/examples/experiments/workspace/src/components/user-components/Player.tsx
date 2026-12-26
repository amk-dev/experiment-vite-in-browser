import { useEffect, useState } from 'react'

const LENGTH = 214
const clock = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export default function Player() {
  const [playing, setPlaying] = useState(false)
  const [at, setAt] = useState(48)

  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => setAt((s) => (s + 1) % LENGTH), 1000)
    return () => clearInterval(timer)
  }, [playing])

  return (
    <article className="w-[320px] bg-[#12211c] p-5 text-[#e6efe9]">
      <div className="relative h-[280px] overflow-hidden rounded-xl bg-[#e4572e]">
        <div className="absolute top-10 left-10 size-52 rounded-full bg-[#f3a712]" />
        <div className="absolute -right-10 -bottom-16 size-56 rounded-full bg-[#29335c]" />
      </div>
      <h2 className="mt-5 text-[19px] font-semibold">Late Harbour</h2>
      <p className="text-[14px] text-[#9db5aa]">The Quiet Machines</p>
      <input
        type="range"
        aria-label="Position"
        min={0}
        max={LENGTH}
        value={at}
        onChange={(e) => setAt(Number(e.target.value))}
        className="mt-4 w-full accent-[#f3a712]"
      />
      <div className="flex justify-between text-[12px] text-[#9db5aa] tabular-nums">
        <span>{clock(at)}</span>
        <span>{clock(LENGTH)}</span>
      </div>
      <button
        onClick={() => setPlaying(!playing)}
        className="mt-3 w-full rounded-full bg-[#e6efe9] py-2.5 text-[14px] font-medium text-[#12211c]"
      >
        {playing ? 'Pause' : 'Play'}
      </button>
    </article>
  )
}

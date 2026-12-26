export default function Ticket() {
  return (
    <article className="flex w-[520px] bg-[#c8d6f0] text-[#16213d]">
      <div className="flex-1 p-7">
        <p className="text-[14px]">Night train to Lisbon</p>
        <div className="mt-5 flex items-baseline gap-4 text-[40px] font-semibold tracking-tight">
          <span>21:40</span>
          <span className="h-px flex-1 self-center bg-[#16213d]/40" />
          <span>07:15</span>
        </div>
        <div className="flex justify-between text-[14px] text-[#3d4a6e]">
          <span>Madrid</span>
          <span>Lisbon</span>
        </div>
      </div>
      <div className="w-[130px] border-l-2 border-dashed border-[#16213d]/30 p-7">
        <p className="text-[14px] text-[#3d4a6e]">Coach</p>
        <p className="text-[28px] font-semibold">12</p>
        <p className="mt-3 text-[14px] text-[#3d4a6e]">Bed</p>
        <p className="text-[28px] font-semibold">41</p>
      </div>
    </article>
  )
}

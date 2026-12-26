export default function Welcome() {
  return (
    <section className="w-[560px] bg-[#f4f1ea] p-12 text-[#1d1b16]">
      <h1 className="text-[44px] leading-[1.05] font-semibold tracking-tight text-balance">
        This canvas is running in your browser tab.
      </h1>
      <p className="mt-6 max-w-[42ch] text-[17px] leading-relaxed text-[#5a554a]">
        Every frame is a live React component. The dev server, the files and the
        shell are all in here with it. Connect your agent on the left, then ask
        it for something.
      </p>
    </section>
  )
}

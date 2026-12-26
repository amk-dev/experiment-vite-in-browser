// In place of the chat: how to connect an agent, and what it is doing.
import { useEffect, useState } from 'react'
import { calls } from '../backend/mcp.js'
import { relay } from '../backend/relay.js'
import { clear } from '../backend/storage.js'
import { progress } from '../backend/tab.js'

const agents = {
  'Claude Code': (url) => `claude mcp add --transport http antidraw-tab ${url}`,
  Codex: (url) => `codex mcp add antidraw-tab --url ${url}`,
  Other: (url) => url,
}
const statusText = {
  on: 'Ready for your agent',
  connecting: 'Connecting…',
  off: 'Off',
}

const stepText = ({ phase, done, total }) =>
  phase === 'start'
    ? 'Starting Vite…'
    : phase === 'resolve'
      ? 'Choosing package versions…'
      : `Installing ${done} of ${total} packages…`

const Copy = ({ text }) => {
  const [copied, setCopied] = useState(false)
  return (
    <button
      onClick={async () => {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
      className="shrink-0 rounded-md bg-white/[0.08] px-2.5 py-1 text-[12px] text-neutral-100 hover:bg-white/[0.14]"
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

// kept outside: the panel goes away when another one is shown
const history = []
calls.on('bash', (command) => note({ tool: 'bash', detail: command }))
calls.on('call', ({ tool, ok, durationMs }) => {
  const started = history.find((c) => c.tool === tool && c.ok === undefined)
  if (started) Object.assign(started, { ok, durationMs })
  else history.unshift({ id: crypto.randomUUID(), tool, ok, durationMs })
  history.length = Math.min(history.length, 100)
  calls.emit('history')
})
function note(call) {
  history.unshift({ id: crypto.randomUUID(), ...call })
  calls.emit('history')
}

export const AgentPanel = () => {
  const [agent, setAgent] = useState('Claude Code')
  const [, update] = useState(0)
  const [step, setStep] = useState(null)
  useEffect(() => {
    const again = () => update((n) => n + 1)
    relay.on('status', again)
    calls.on('history', again)
    progress.on('change', setStep)
    return () => {
      relay.off('status', again)
      calls.off('history', again)
      progress.off('change', setStep)
    }
  }, [])
  const command = agents[agent](relay.url)

  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px] text-neutral-400">
      <div className="flex items-center gap-2 border-b border-[#333] p-2 pl-4">
        <span className="py-0.5 font-medium text-neutral-200">Agent</span>
        <span
          className={`ml-auto size-2 rounded-full ${relay.status === 'on' ? 'bg-emerald-400' : 'bg-neutral-500'}`}
        />
        <span role="status">
          {step ? stepText(step) : statusText[relay.status]}
        </span>
      </div>

      <div className="flex flex-col gap-3 border-b border-[#333] p-4">
        <p className="m-0 leading-relaxed">
          This canvas runs in your browser tab. Connect your agent and it can
          design here with you.
        </p>
        <div className="flex gap-1" role="group" aria-label="Your agent">
          {Object.keys(agents).map((name) => (
            <button
              key={name}
              aria-pressed={agent === name}
              onClick={() => setAgent(name)}
              className={`rounded-md px-2.5 py-1 text-[12px] ${agent === name ? 'bg-white/[0.1] text-neutral-50' : 'hover:bg-white/[0.06] hover:text-neutral-100'}`}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 rounded-lg bg-[#1f1f1f] p-2 pl-3">
          <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-neutral-200">
            {command}
          </code>
          <Copy text={command} />
        </div>
        <p className="m-0 text-[12px] leading-relaxed">
          Anyone with this address can change this canvas, but nothing else on
          your computer. Keep the tab open while your agent works.
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
          <button
            className="hover:text-neutral-100"
            onClick={() =>
              relay.status === 'off' ? relay.connect() : relay.disconnect()
            }
          >
            {relay.status === 'off' ? 'Connect' : 'Disconnect'}
          </button>
          <button
            className="hover:text-neutral-100"
            onClick={() => relay.renew()}
          >
            New address
          </button>
          <button
            className="hover:text-neutral-100"
            onClick={async () => {
              if (!confirm('Delete your changes and start over?')) return
              await clear()
              location.reload()
            }}
          >
            Start over
          </button>
        </div>
      </div>

      <ol className="m-0 flex min-h-0 flex-1 list-none flex-col gap-2 overflow-y-auto p-4">
        {history.length === 0 && (
          <li className="leading-relaxed">
            Then try: “Design five pricing cards, each in a different style.”
          </li>
        )}
        {history.map((call) => (
          <li key={call.id} className="flex flex-col gap-1">
            <span className="flex items-center gap-2 text-neutral-200">
              {call.tool}
              <span className="ml-auto text-[11px] text-neutral-400">
                {call.ok === undefined
                  ? 'Running…'
                  : `${call.ok ? '' : 'Failed, '}${call.durationMs} ms`}
              </span>
            </span>
            {call.detail && (
              <pre className="m-0 max-h-24 overflow-hidden rounded-md bg-[#1f1f1f] p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                {call.detail.slice(0, 600)}
              </pre>
            )}
          </li>
        ))}
      </ol>
    </div>
  )
}

// There is no chat in here: the user's own agent does the work. Comments and
// design edits stay as they are, which is where its tools find them.
import { toast } from 'sonner'
import { FLOAT, floatShadow } from '@/renderer/comments/pieces'

async function send({ prompt, commentIds, editIds }) {
  const text = commentIds
    ? 'Do the open comments on my Antidraw canvas.'
    : editIds
      ? 'Write my pending Antidraw design edits into the code.'
      : prompt
  const copied = await navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  )
  toast(
    copied
      ? 'Prompt copied. Paste it into your agent.'
      : `Ask your agent: ${text.slice(0, 200)}`,
    {
      className: `${FLOAT} px-3 py-2 text-[13px] text-neutral-200`,
      style: floatShadow,
    },
  )
}

export const useSendToChat = () => ({ send, isPending: false })

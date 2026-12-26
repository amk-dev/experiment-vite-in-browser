// Pierre's file icons: the same in the tree and on the tabs.
import {
  createFileTreeIconResolver,
  getBuiltInSpriteSheet,
} from '@pierre/trees'

export const icons = {
  set: 'complete',
  colored: true,
  folder: {
    open: 'file-tree-builtin-folder-open',
    closed: 'file-tree-builtin-folder',
  },
}
const { resolveIcon } = createFileTreeIconResolver(icons)
// The tree's own colors, which stay inside the tree.
const colors = {
  react: '#68cdf2',
  typescript: '#69b1ff',
  javascript: '#ffd452',
  css: '#9d6afb',
  html: '#ffa359',
  json: '#ffa359',
  svg: '#ffa359',
  npm: '#ff6762',
  markdown: '#5ecc71',
  image: '#ff678d',
  tailwind: '#68cdf2',
}
const sprite = { __html: getBuiltInSpriteSheet(icons.set) }

export const FileIcon = ({ path }) => {
  const icon = resolveIcon('file-tree-icon-file', path)
  return (
    <svg
      aria-hidden="true"
      width={14}
      height={14}
      viewBox={icon.viewBox ?? '0 0 16 16'}
      className="shrink-0"
      style={{ color: colors[icon.token] ?? '#adadb1' }}
    >
      <use href={`#${icon.name}`} />
    </svg>
  )
}
/** The drawings, once in the page. */
export const FileIcons = () => <div hidden dangerouslySetInnerHTML={sprite} />

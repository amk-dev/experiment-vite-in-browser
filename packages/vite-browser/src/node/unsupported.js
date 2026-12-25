// Stand-in for packages that only make sense next to a real OS.
const fail = () => {
  throw new Error(
    'This feature needs Node.js and is not available in vite-browser',
  )
}
export default fail

import path from 'node:path'
// just-bash on the files of the dev server.
import { Bash, InMemoryFs, MountableFs, defineCommand } from 'just-bash'
import { ROOT } from './paths.js'
import {
  getServer,
  install,
  remove,
  rename,
  startServer,
  writeFile,
} from './tab.js'

const decoder = new TextDecoder()
const encoder = new TextEncoder()
const toBytes = (content, options) => {
  if (typeof content !== 'string') return content
  const encoding = typeof options === 'string' ? options : options?.encoding
  return encoding === 'binary' || encoding === 'latin1'
    ? Uint8Array.from(content, (c) => c.charCodeAt(0))
    : encoder.encode(content)
}
const unsupported = (what) => async () => {
  throw new Error(`${what} is not supported here`)
}

/** `/src` in here is `/app/src` in the shell and for Vite. */
class WorkspaceFs {
  at = (name) => path.join(ROOT, name)
  get fs() {
    return getServer().fs
  }
  async readFile(name, options) {
    const encoding = typeof options === 'string' ? options : options?.encoding
    const bytes = await this.readFileBuffer(name)
    return encoding === 'binary' || encoding === 'latin1'
      ? Array.from(bytes, (b) => String.fromCharCode(b)).join('')
      : decoder.decode(bytes)
  }
  async readFileBuffer(name) {
    if ((await this.stat(name)).isDirectory)
      throw Object.assign(new Error(`EISDIR: ${name}`), { code: 'EISDIR' })
    return this.fs.readFile(this.at(name))
  }
  writeFile(name, content, options) {
    return writeFile(this.at(name), toBytes(content, options))
  }
  async appendFile(name, content, options) {
    const before = (await this.exists(name))
      ? await this.readFileBuffer(name)
      : new Uint8Array()
    const added = toBytes(content, options)
    const all = new Uint8Array(before.length + added.length)
    all.set(before)
    all.set(added, before.length)
    await writeFile(this.at(name), all)
  }
  exists(name) {
    return this.fs.exists(this.at(name))
  }
  async stat(name) {
    const { isDirectory, size, mtimeMs } = await this.fs.stat(this.at(name))
    return {
      isFile: !isDirectory,
      isDirectory,
      isSymbolicLink: false,
      mode: isDirectory ? 0o755 : 0o644,
      size,
      mtime: new Date(mtimeMs),
    }
  }
  lstat(name) {
    return this.stat(name)
  }
  async mkdir(name, { recursive = false } = {}) {
    if (!recursive && (await this.exists(name)))
      throw Object.assign(new Error(`EEXIST: ${name}`), { code: 'EEXIST' })
    await this.fs.mkdir(this.at(name))
  }
  async readdir(name) {
    return (await this.fs.readdir(this.at(name))).map((entry) => entry.name)
  }
  async readdirWithFileTypes(name) {
    return (await this.fs.readdir(this.at(name))).map((entry) => ({
      name: entry.name,
      isFile: !entry.isDirectory,
      isDirectory: entry.isDirectory,
      isSymbolicLink: false,
    }))
  }
  async rm(name, { recursive = false, force = false } = {}) {
    if (!(await this.exists(name))) {
      if (force) return
      throw Object.assign(new Error(`ENOENT: ${name}`), { code: 'ENOENT' })
    }
    if (
      !recursive &&
      (await this.stat(name)).isDirectory &&
      (await this.readdir(name)).length
    )
      throw Object.assign(new Error(`ENOTEMPTY: ${name}`), {
        code: 'ENOTEMPTY',
      })
    await remove(this.at(name))
  }
  async cp(from, to, options) {
    if (!(await this.stat(from)).isDirectory)
      return writeFile(this.at(to), await this.readFileBuffer(from))
    if (!options?.recursive) throw new Error(`EISDIR: ${from}`)
    await this.fs.mkdir(this.at(to))
    for (const name of await this.readdir(from))
      await this.cp(`${from}/${name}`, `${to}/${name}`, options)
  }
  mv(from, to) {
    return rename(this.at(from), this.at(to))
  }
  resolvePath(base, name) {
    return path.resolve(base, name)
  }
  getAllPaths() {
    return []
  }
  async realpath(name) {
    await this.stat(name)
    return path.resolve('/', name)
  }
  async chmod() {}
  async utimes() {}
  symlink = unsupported('A symbolic link')
  link = unsupported('A link')
  readlink = unsupported('A symbolic link')
}

const result = (stdout, stderr = '', exitCode = 0) => ({
  stdout,
  stderr,
  exitCode,
})

async function build() {
  const files = await getServer().build()
  await getServer().fs.rm(`${ROOT}/dist`)
  const lines = []
  for (const [name, content] of Object.entries(files)) {
    await getServer().fs.writeFile(`${ROOT}/dist/${name}`, content)
    lines.push(`dist/${name}  ${(content.length / 1000).toFixed(1)} kB`)
  }
  return result(`${lines.join('\n')}\n✓ built\n`)
}

const npm = defineCommand('npm', async ([command, ...args]) => {
  if (['install', 'i', 'add'].includes(command)) {
    const packages = args.filter((arg) => !arg.startsWith('-'))
    const dev = args.some((arg) => arg === '-D' || arg === '--save-dev')
    const count = await install(packages, { dev })
    return result(`added ${count} packages\n`)
  }
  if (command === 'run' && args[0] === 'build') return build()
  if (command === 'run' && args[0] === 'dev')
    return result('Vite is always running here: the canvas shows it.\n')
  return result(
    '',
    `npm ${command ?? ''}: only install and "run build" work here\n`,
    1,
  )
})
const vite = defineCommand('vite', async ([command]) =>
  command === 'build'
    ? build()
    : result('Vite is always running here: the canvas shows it.\n'),
)
const npx = defineCommand('npx', async ([command, ...args], ctx) =>
  command === 'vite'
    ? vite.execute(args, ctx)
    : result('', `npx ${command ?? ''}: only vite can run in this tab\n`, 1),
)
const node = defineCommand('node', async () =>
  result(
    '',
    'node: there is no Node.js in this tab, only a shell and Vite\n',
    1,
  ),
)

let bash
const TIMEOUT = 60_000
const OUTPUT_LIMIT = 30_000
const cut = (text) =>
  text.length > OUTPUT_LIMIT
    ? `${text.slice(0, OUTPUT_LIMIT)}\n… ${text.length - OUTPUT_LIMIT} more characters\n`
    : text

let last = Promise.resolve()
/** One command at a time: they share their files. */
export function runInTab(command) {
  const run = last.then(async () => {
    await startServer()
    bash ??= new Bash({
      fs: new MountableFs({
        base: new InMemoryFs(),
        mounts: [{ mountPoint: ROOT, filesystem: new WorkspaceFs() }],
      }),
      cwd: ROOT,
      env: { HOME: ROOT, PWD: ROOT },
      customCommands: [npm, vite, npx, node],
      defenseInDepth: false,
    })
    const signal = AbortSignal.timeout(TIMEOUT)
    const output = await Promise.race([
      bash.exec(command, { signal }),
      new Promise((resolve) =>
        signal.addEventListener('abort', () =>
          resolve(result('', `Stopped after ${TIMEOUT / 1000} seconds\n`, 124)),
        ),
      ),
    ])
    return {
      stdout: cut(output.stdout),
      stderr: cut(output.stderr),
      exitCode: output.exitCode,
    }
  })
  last = run.catch(() => {})
  return run
}

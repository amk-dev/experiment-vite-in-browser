// Decides which version of which package goes into which `node_modules`,
// following npm's rules: as high as possible, nested only on conflicts.
import semver from 'semver'

export interface Manifest {
  name: string
  version: string
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, { optional?: boolean }>
  os?: string[]
  cpu?: string[]
  libc?: string[]
  deprecated?: string
  dist: { tarball: string; integrity?: string; shasum?: string }
}
export interface Packument {
  name: string
  'dist-tags': Record<string, string>
  versions: Record<string, Manifest>
}
export interface RootManifest {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  overrides?: Record<string, unknown>
}

export interface TreeNode {
  /** Name of the directory, which differs from `manifest.name` for `npm:` aliases. */
  name: string
  manifest: Manifest
  parent: TreeNode | null
  children: Map<string, TreeNode>
}

interface Edge {
  from: TreeNode
  to: TreeNode
}

export interface ResolveOptions {
  getPackument: (name: string) => Promise<Packument>
  /** Packages that are never installed, because the host provides them. */
  isProvided: (name: string) => boolean
  warn: (message: string) => void
}

/** Prebuilt binaries for one platform. Their WASM variants do run here. */
export const isNative = ({
  name,
  os,
  cpu,
  libc,
}: Pick<Manifest, 'os' | 'cpu' | 'libc'> & { name: string }): boolean =>
  name.endsWith('-wasm32-wasi')
    ? /oxlint|oxfmt/.test(name)
    : !!(os || cpu || libc)

/** Location relative to the project, e.g. `node_modules/a/node_modules/b` */
export function getLocation(node: TreeNode): string {
  const own = `node_modules/${node.name}`
  return node.parent?.parent ? `${getLocation(node.parent)}/${own}` : own
}

export function pickVersion(
  packument: Packument,
  range: string,
): Manifest | undefined {
  const { versions } = packument
  const tags = packument['dist-tags']
  range = range.trim() || '*'
  if (Object.hasOwn(tags, range)) return versions[tags[range]]
  if (Object.hasOwn(versions, range)) return versions[range]
  const { latest } = tags
  if (
    latest &&
    versions[latest] &&
    !versions[latest].deprecated &&
    semver.satisfies(latest, range, { loose: true })
  )
    return versions[latest]
  const all = Object.keys(versions)
  const best =
    semver.maxSatisfying(
      all.filter((v) => !versions[v].deprecated),
      range,
      { loose: true },
    ) ?? semver.maxSatisfying(all, range, { loose: true })
  return best ? versions[best] : undefined
}

/** Splits `npm:other@^1` aliases. */
function parseSpec(
  name: string,
  range: string,
): { target: string; range: string } {
  if (range.startsWith('npm:')) {
    const spec = range.slice(4)
    const at = spec.indexOf('@', 1)
    return at < 0
      ? { target: spec, range: '*' }
      : { target: spec.slice(0, at), range: spec.slice(at + 1) }
  }
  if (
    /^(?:git|github|https?|file|link|workspace|portal|patch|catalog)[:+]|^[^@\s/]+\/\S+$/.test(
      range,
    )
  ) {
    throw new Error(
      `Cannot install "${name}@${range}": only packages from the npm registry are supported`,
    )
  }
  return { target: name, range }
}

export async function resolveTree(
  root: RootManifest,
  options: ResolveOptions,
): Promise<TreeNode> {
  const { getPackument, isProvided, warn } = options
  const tree: TreeNode = {
    name: '',
    manifest: { name: '', version: '0.0.0', dist: { tarball: '' } },
    parent: null,
    children: new Map(),
  }
  const edges = new Map<string, Edge[]>()

  const lookup = (from: TreeNode, name: string) => {
    for (let node: TreeNode | null = from; node; node = node.parent) {
      const found = node.children.get(name)
      if (found) return found
    }
  }
  const isBelow = (node: TreeNode, ancestor: TreeNode) => {
    for (let n: TreeNode | null = node; n; n = n.parent)
      if (n === ancestor) return true
    return false
  }
  const satisfies = (node: TreeNode, target: string, range: string) =>
    node.manifest.name === target &&
    (semver.validRange(range, { loose: true })
      ? semver.satisfies(node.manifest.version, range, { loose: true })
      : true)

  /** The highest `node_modules` that is visible from `from` and disturbs nobody. */
  function findParent(from: TreeNode, name: string): TreeNode {
    let best = from
    for (let node: TreeNode | null = from; node; node = node.parent) {
      if (node.children.has(name)) break
      const shadows = edges
        .get(name)
        ?.some((edge) => isBelow(edge.from, node!) && !isBelow(edge.to, node!))
      if (!shadows) best = node
    }
    return best
  }

  /** `others` are ranges that the version should satisfy as well, if there is such a version. */
  async function fetchManifest(
    name: string,
    spec: string,
    others: string[] = [],
  ): Promise<Manifest> {
    const { target, range } = parseSpec(name, spec)
    const packument = await getPackument(target)
    if (others.length) {
      const versions = Object.fromEntries(
        Object.entries(packument.versions).filter(([version]) =>
          others.every((other) =>
            semver.satisfies(version, other, { loose: true }),
          ),
        ),
      )
      const manifest = pickVersion({ ...packument, versions }, range)
      if (manifest) return manifest
    }
    const manifest = pickVersion(packument, range)
    if (!manifest)
      throw new Error(`No version of "${target}" matches "${range}"`)
    return manifest
  }

  const overrides = Object.fromEntries(
    Object.entries(root.overrides ?? {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  )

  interface Request {
    from: TreeNode
    name: string
    range: string
    optional: boolean
    peer: boolean
  }

  function getRequests(
    node: TreeNode,
    manifest: RootManifest & Partial<Manifest>,
  ): Request[] {
    const optional = manifest.optionalDependencies ?? {}
    const all = {
      ...(node === tree ? manifest.devDependencies : undefined),
      ...manifest.dependencies,
      ...optional,
    }
    return Object.entries(all)
      .filter(([name]) => !isProvided(name))
      .map(([name, range]) => ({
        from: node,
        name,
        range: node === tree ? range : (overrides[name] ?? range),
        optional: name in optional,
        peer: false,
      }))
  }
  function getPeerRequests(node: TreeNode): Request[] {
    const { peerDependencies = {}, peerDependenciesMeta = {} } = node.manifest
    return Object.entries(peerDependencies)
      .filter(
        ([name]) => !peerDependenciesMeta[name]?.optional && !isProvided(name),
      )
      .map(([name, range]) => ({
        from: node.parent!,
        name,
        range,
        optional: false,
        peer: true,
      }))
  }

  /** Places what is missing, returns the new nodes. */
  async function process(requests: Request[]): Promise<TreeNode[]> {
    const manifests = await Promise.all(
      requests.map(({ from, name, range, optional, peer }) => {
        const found = lookup(from, name)
        if (
          found &&
          (peer ||
            satisfies(
              found,
              parseSpec(name, range).target,
              parseSpec(name, range).range,
            ))
        )
          return
        // one version of a peer dependency has to suit everyone who asks for it
        const others = peer
          ? requests
              .filter((other) => other.peer && other.name === name)
              .map((other) => other.range)
          : []
        return fetchManifest(name, range, others).catch((error: Error) => {
          if (optional) return
          throw error
        })
      }),
    )
    const added: TreeNode[] = []
    requests.forEach(({ from, name, range, peer }, index) => {
      const { target, range: wanted } = parseSpec(name, range)
      let node = lookup(from, name)
      const matches = node && satisfies(node, target, wanted)
      if (!matches) {
        if (node && peer) {
          warn(
            `${name}@${node.manifest.version} does not satisfy the peer dependency "${range}" of a package`,
          )
        } else {
          const manifest = manifests[index]
          if (!manifest) return
          if (isNative(manifest)) return
          const parent = findParent(from, name)
          node = { name, manifest, parent, children: new Map() }
          parent.children.set(name, node)
          added.push(node)
        }
      }
      if (!edges.has(name)) edges.set(name, [])
      edges.get(name)!.push({ from, to: node! })
    })
    return added
  }

  let pending = await process(getRequests(tree, root))
  const withPeers: TreeNode[] = []
  while (pending.length || withPeers.length) {
    if (pending.length) {
      withPeers.push(...pending)
      pending = await process(
        pending.flatMap((node) => getRequests(node, node.manifest)),
      )
    } else {
      // after everything else, so that peers find what others brought along
      pending = await process(withPeers.splice(0).flatMap(getPeerRequests))
    }
  }
  return tree
}

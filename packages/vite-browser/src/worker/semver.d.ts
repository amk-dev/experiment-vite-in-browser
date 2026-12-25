declare module 'semver' {
  interface Options {
    loose?: boolean
    includePrerelease?: boolean
  }
  const semver: {
    satisfies(version: string, range: string, options?: Options): boolean
    maxSatisfying(
      versions: string[],
      range: string,
      options?: Options,
    ): string | null
    validRange(range: string, options?: Options): string | null
  }
  export default semver
}

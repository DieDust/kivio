// Treat a whole line as a location. Leave URLs, shell commands and prose alone.
export function pathTrail(path: string, includeName = false) {
  const root = path.match(/^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/]|~?\/(?=[^\s/]+\/))/i)?.[0]
  if (!root) return null
  const parts = path.slice(root.length).split(/[\\/]+/).filter(Boolean)
  const name = parts.pop()
  if (!name) return null

  // Keep the root and the nearest folders when a deep path would crowd out the name.
  const shorten = parts.length > 2 && (parts.length > 4 || path.length > 38)
  const folders = shorten ? ['…', ...parts.slice(includeName ? -1 : -2)] : parts
  const drive = root.length > 1 && (folders.length || includeName) ? root.slice(0, -1) : root
  return { name, parents: [drive, ...folders] }
}

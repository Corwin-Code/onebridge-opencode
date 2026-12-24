import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { lstat, readdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

const upstreamTag = "v" + JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).version
const { GITHUB_SHA: commit, SIDECAR_VERSION: version } = process.env
if (!commit || !/^[a-f0-9]{40}$/.test(commit)) throw new Error("Invalid commit")
if (!version?.startsWith(upstreamTag + "-ob.") || !/^v\d+\.\d+\.\d+-ob\.[1-9]\d*$/.test(version)) {
  throw new Error("Sidecar tag does not match the upstream version")
}

const directory = process.argv[2]
const targets = ["aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-pc-windows-msvc"]
const files = await readdir(directory)
if (files.length !== targets.length) throw new Error("Expected exactly three Sidecar binaries")
const assets = {}
for (const target of targets) {
  const name = "opencode-" + target + (target.endsWith("-msvc") ? ".exe" : "")
  const path = join(directory, name)
  const file = await lstat(path)
  if (!files.includes(name) || !file.isFile() || file.size === 0) throw new Error("Invalid asset: " + name)
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  assets[target] = { name, size: file.size, sha256: hash.digest("hex") }
}

// Only downstream of all three native smoke checks, including the embedded Rune assets.
const manifest = { version, upstreamTag, commit, webUiIncluded: true, assets }
await writeFile(join(directory, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" })

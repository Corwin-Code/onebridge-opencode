import { NodeFileSystem } from "@effect/platform-node"
import { ServerProcess } from "@opencode/server/process"
import { describe, expect } from "bun:test"
import { randomUUID } from "node:crypto"
import { Effect } from "effect"
import { HttpServer } from "effect/http"
import { it } from "../../core/test/lib/effect"
import { sidecar } from "../src/services/onebridge"
import { WebUi } from "../src/services/web-ui"

const start = Effect.fnUntraced(function* (embed: boolean, disableShare: boolean, token?: string) {
  const password = randomUUID()
  const cors = ["http://localhost:*", "tauri://localhost", "http://tauri.localhost", "*", "https://example.org"]
  const transform = yield* WebUi.handler({
    assets: { "index.html": "<html><body>Rune</body></html>", "boot.js": "export default 42" },
    sidecar: sidecar({ embed, disableShare, password, token, cors }),
  })
  const server = yield* ServerProcess.start<never, never>(
    {
      hostname: "127.0.0.1",
      port: 0,
      password,
      cors,
      config: { disableShare, content: JSON.stringify({ share: "auto" }) },
      database: { path: ":memory:" },
      models: { fetch: false },
    },
    undefined,
    transform,
  )
  const base = HttpServer.formatAddress(server.address)
  const basic = { authorization: "Basic " + btoa("opencode:" + password) }
  const get = (path: string, headers: Record<string, string> = {}, method = "GET") =>
    Effect.promise(() => fetch(base + path, { method, headers, redirect: "manual" }))
  return { get, basic }
}, Effect.provide(NodeFileSystem.layer))

describe("OneBridge Sidecar", () => {
  it.live("share policy precedes legacy SPA fallback, independently of embedding", () =>
    Effect.gen(function* () {
      const { get, basic } = yield* start(false, true)
      for (const path of ["/session/id/share", "/api/session/id/share", "/api/v2/sessions/id/publish/", "/api/share"]) {
        const response = yield* get(path, basic, "POST")
        expect(response.status).toBe(403)
        expect(yield* Effect.promise(() => response.text())).toContain("Session sharing is disabled")
      }
      expect((yield* get("/")).status).toBe(200)
      expect((yield* get("/api/info")).status).toBe(401)
      expect((yield* get("/api/info", basic)).status).toBe(200)
      const config = yield* get("/api/config", basic)
      expect(config.status).toBe(200)
      const entries = yield* Effect.promise(() => config.json() as Promise<{ info?: { share?: string } }[]>)
      expect(entries.flatMap((entry) => entry.info?.share ?? [])).toEqual(["auto", "disabled"])
    }),
  )

  it.live("leaves upstream public shell & Basic challenge unchanged when off, even with a token", () =>
    Effect.gen(function* () {
      const { get } = yield* start(false, false, randomUUID())
      const page = yield* get("/")
      expect(page.headers.get("content-security-policy")).not.toContain("frame-ancestors")
      expect(yield* Effect.promise(() => page.text())).not.toContain("onebridge")
      expect((yield* get("/api/info")).headers.get("www-authenticate")).toContain("Basic")
      expect((yield* get("/auth/embed?token=x")).headers.has("set-cookie")).toBe(false)
      expect((yield* get("/session/id/share", {}, "POST")).status).toBe(405)
    }),
  )

  it.live("exchanges once, accepts the local session or Basic, and preserves CSP", () =>
    Effect.gen(function* () {
      const token = randomUUID()
      const { get, basic } = yield* start(true, true, token)
      const url = "/auth/embed?token=" + token
      for (const path of ["/", "/boot.js", "/api/info", "/auth/embed", "/auth/embed?token=bad", url + "&token=x"]) {
        const r = yield* get(path)
        expect(r.status).toBe(401)
        expect(r.headers.has("www-authenticate")).toBe(false)
        expect(r.headers.has("set-cookie")).toBe(false)
      }
      expect((yield* get("/api/session/id/share", {}, "POST")).status).toBe(401)
      expect((yield* get(url, {}, "POST")).status).toBe(401)
      expect((yield* get(url, { origin: "http://localhost:80.evil.invalid" })).status).toBe(403)
      expect((yield* get(url, { referer: "https://example.org/" })).status).toBe(403)
      const login = yield* get(url, { origin: "http://localhost:1420" })
      expect(login.status).toBe(302)
      expect(login.headers.get("location")).toBe("/")
      expect(login.headers.get("cache-control")).toBe("no-store")
      expect(login.headers.get("referrer-policy")).toBe("no-referrer")
      const value = login.headers.get("set-cookie")!
      expect(value).toContain("HttpOnly")
      expect(value).toContain("SameSite=Lax")
      expect(value).not.toContain(token)
      expect((yield* get(url)).status).toBe(401)
      const cookie = value.split(";")[0]
      const page = yield* get("/", { cookie })
      expect(page.status).toBe(200)
      const csp = page.headers.get("content-security-policy")!
      expect(csp).toContain("'wasm-unsafe-eval'")
      expect(csp.split("frame-ancestors ")[1]).toBe(
        "'self' http://localhost:* tauri://localhost http://tauri.localhost",
      )
      expect(yield* Effect.promise(() => page.text())).toContain('data-onebridge-embed="1"')
      expect((yield* get("/boot.js", { cookie })).status).toBe(200)
      expect((yield* get("/api/info", { cookie })).status).toBe(200)
      expect((yield* get("/api/info", { cookie: cookie + "x" })).status).toBe(401)
      expect((yield* get("/api/info", { cookie, origin: "https://example.org" })).status).toBe(403)
      expect((yield* get("/api/info", basic)).status).toBe(200)
      expect((yield* get("/api/session/id/share", { cookie }, "POST")).status).toBe(403)
    }),
  )

  it.live("requires an explicit token, and partitions cross-site Tauri sessions", () =>
    Effect.gen(function* () {
      const missing = yield* start(true, false)
      expect((yield* missing.get("/auth/embed?token=")).status).toBe(401)
      expect((yield* missing.get("/", missing.basic)).status).toBe(200)
      const token = randomUUID()
      const { get } = yield* start(true, false, token)
      const login = yield* get("/auth/embed?token=" + token, { origin: "tauri://localhost" })
      expect(login.status).toBe(302)
      expect(login.headers.get("set-cookie")).toContain("SameSite=None; Secure; Partitioned")
    }),
  )
})

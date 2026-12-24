import { authorizedRequest } from "@opencode/server/middleware/authorization"
import { Effect, Option } from "effect"
import { Headers, HttpServerRequest, HttpServerResponse } from "effect/http"
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"

type Options = {
  readonly embed: boolean
  readonly disableShare: boolean
  readonly token?: string
  readonly password: string
  readonly cors?: readonly string[]
}

const local = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::(?:\*|\d{1,5}))?$/
const tauri = /^(?:https?:\/\/tauri\.localhost|tauri:\/\/localhost)$/

function matches(origin: string, allowed: readonly string[]) {
  return allowed.includes(origin) || (local.test(origin) && allowed.includes(origin.replace(/:\d+$/, ":*")))
}

function deny(status: 401 | 403, message: string) {
  return HttpServerResponse.jsonUnsafe(
    { _tag: status === 401 ? "UnauthorizedError" : "ForbiddenError", message },
    { status, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } },
  )
}

function share(path: string) {
  // v2.6.7 has no session publish endpoint. Cover legacy clients before SPA fallback and scoped API paths.
  const normalized = path.replace(/%2f/gi, "/").replace(/\/+/g, "/").replace(/\/$/, "")
  return (
    /(?:^|\/)sessions?\/(?:[^/]+\/)?(?:share|publish)$/i.test(normalized) ||
    /^\/(?:api\/(?:v\d+\/)?)?share$/i.test(normalized)
  )
}

function digest(value: string) {
  return createHash("sha256").update(value).digest()
}

export function sidecar(options: Options) {
  if (!options.embed && !options.disableShare) return
  const disableShare = options.disableShare
  const allowed = (options.cors ?? []).filter((value) => local.test(value) || tauri.test(value))
  const ancestors = options.embed ? ["'self'", ...allowed].join(" ") : undefined
  const auth = { username: "opencode", password: Option.some(options.password) }
  const basic = "Basic " + Buffer.from("opencode:" + options.password).toString("base64")
  // Neither the bootstrap secret nor a reusable server password goes to Rune or browser storage.
  let pending = options.embed && options.token?.trim() ? digest(options.token) : undefined
  let session: { host: string; hash: Buffer } | undefined

  function protect<E, R>(app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) {
    return Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const url = URL.parse(request.url, "http://localhost")
      const blocked = disableShare && url && request.method !== "DELETE" && share(url.pathname)
      const serve = blocked ? Effect.succeed(deny(403, "Session sharing is disabled")) : app
      if (!ancestors) return yield* serve

      const { host, origin, referer } = request.headers
      if (!url || !host || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host)) {
        return deny(403, "Loopback access required")
      }
      const self = "http://" + host
      const parent = referer && URL.parse(referer)
      const source = origin ?? (parent ? parent.protocol + "//" + parent.host : undefined)
      if (source && source !== self && !matches(source, allowed)) return deny(403, "Origin not allowed")
      const name = "ob_embed_" + (URL.parse(self)?.port || "80")
      if (url.pathname === "/auth/embed") {
        const tokens = url.searchParams.getAll("token")
        if (
          request.method !== "GET" ||
          !pending ||
          tokens.length !== 1 ||
          !timingSafeEqual(digest(tokens[0]), pending)
        ) {
          return deny(401, "Invalid or expired embed token")
        }
        pending = undefined
        const value = randomBytes(32).toString("base64url")
        session = { host, hash: digest(value) }
        // Lax cookies cannot travel inside a cross-site Tauri frame. Partition that session by its top-level site.
        const site = request.headers["sec-fetch-site"]
        const cross =
          site === "cross-site" ||
          (source && tauri.test(source)) ||
          (!site && request.headers["sec-fetch-dest"] === "iframe" && allowed.some((x) => tauri.test(x)))
        const policy = cross ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax"
        return HttpServerResponse.empty({
          status: 302,
          headers: {
            location: "/",
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
            "content-security-policy": "frame-ancestors " + ancestors,
            "set-cookie": `${name}=${value}; Path=/; HttpOnly; ${policy}`,
          },
        })
      }

      const cookie = request.cookies[name]
      if (cookie && session?.host === host && timingSafeEqual(digest(cookie), session.hash)) {
        // Only same-origin Rune requests can use ambient authority for API calls.
        if (source && source !== self && (request.method !== "GET" || url.pathname.startsWith("/api/"))) {
          return deny(403, "Use the embedded app origin")
        }
        const headers = Headers.set(Headers.remove(request.headers, "cookie"), "authorization", basic)
        return yield* Effect.provideService(serve, HttpServerRequest.HttpServerRequest, request.modify({ headers }))
      }
      if (
        !request.headers.authorization ||
        url.searchParams.has("auth_token") ||
        !(yield* authorizedRequest(request, auth))
      ) {
        return deny(401, "Authentication required")
      }
      return yield* serve
    })
  }

  return { ancestors, protect }
}

export type Sidecar = ReturnType<typeof sidecar>

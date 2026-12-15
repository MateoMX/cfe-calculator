/**
 * Minimal HTTP(S) client for the CFE portal, built on Node built-ins only.
 *
 * app.cfe.mx does not send its intermediate certificate, so a plain
 * `fetch`/`https.request` fails with UNABLE_TO_VERIFY_LEAF_SIGNATURE. When that
 * happens we do what browsers do ("AIA chasing"): read the leaf certificate
 * without verifying it, download the issuer from its Authority Information
 * Access "CA Issuers" URI, and retry with that intermediate added to Node's
 * root store. Verification is never disabled for the data request itself.
 */
import { X509Certificate } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import { FETCH_RETRIES, FETCH_TIMEOUT_MS, USER_AGENT } from './expectedSchema.ts'
import type { PageFetchResult } from './types.ts'

export interface HttpRequest {
  url: string
  method?: 'GET' | 'POST'
  /** application/x-www-form-urlencoded body (POST only). */
  form?: string
  timeoutMs?: number
}

export interface HttpResponse {
  status: number
  body: string
  location?: string
}

/** Low-level transport, injectable for tests. */
export type HttpTransport = (request: HttpRequest) => Promise<HttpResponse>

const CHAIN_ERROR_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
])

/** Extra intermediates (PEM) learned through AIA, by host. */
const intermediateCache = new Map<string, string>()

function errorCode(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error) {
    return String((error as { code: unknown }).code)
  }
  return undefined
}

function rawRequest(request: HttpRequest, ca?: string[]): Promise<HttpResponse> {
  const url = new URL(request.url)
  const method = request.method ?? 'GET'
  const timeoutMs = request.timeoutMs ?? FETCH_TIMEOUT_MS
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml',
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    headers['Content-Length'] = String(Buffer.byteLength(request.form ?? ''))
  }
  const lib = url.protocol === 'http:' ? http : https
  return new Promise((resolve, reject) => {
    const req = lib.request(
      url,
      { method, headers, timeout: timeoutMs, ...(ca && url.protocol === 'https:' ? { ca } : {}) },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            location: res.headers.location,
          }),
        )
        res.on('error', reject)
      },
    )
    req.on('timeout', () => req.destroy(new Error(`Timeout after ${timeoutMs} ms`)))
    req.on('error', reject)
    if (method === 'POST') req.write(request.form ?? '')
    req.end()
  })
}

function downloadBuffer(url: string, timeoutMs: number, redirects = 3): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http
    const req = lib.get(url, { timeout: timeoutMs, headers: { 'User-Agent': USER_AGENT } }, (res) => {
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400 && res.headers.location && redirects > 0) {
        res.resume()
        resolve(downloadBuffer(new URL(res.headers.location, url).toString(), timeoutMs, redirects - 1))
        return
      }
      if (status !== 200) {
        res.resume()
        reject(new Error(`HTTP ${status} downloading ${url}`))
        return
      }
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => resolve(Buffer.concat(chunks)))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error(`Timeout downloading ${url}`)))
    req.on('error', reject)
  })
}

/** Returns the leaf's "CA Issuers" URIs, read without verifying the chain. */
function readCaIssuerUris(host: string, port: number, timeoutMs: number): Promise<string[]> {
  return new Promise((resolve, reject) => {
    // Inspection only: nothing is sent over this socket.
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false }, () => {
      const cert = socket.getPeerCertificate(false)
      socket.end()
      const uris = cert?.infoAccess?.['CA Issuers - URI'] ?? []
      resolve(uris.filter((uri) => /^https?:\/\//.test(uri)))
    })
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error(`TLS inspect timeout for ${host}`)))
    socket.on('error', reject)
  })
}

/** Converts DER or PEM certificate bytes to PEM. */
export function certificateToPem(buffer: Buffer): string {
  return new X509Certificate(buffer).toString()
}

async function resolveIntermediate(host: string, port: number, timeoutMs: number): Promise<string> {
  const cached = intermediateCache.get(host)
  if (cached) return cached
  const uris = await readCaIssuerUris(host, port, timeoutMs)
  if (uris.length === 0) throw new Error(`Leaf certificate for ${host} has no CA Issuers URI`)
  let lastError: unknown
  for (const uri of uris) {
    try {
      const pem = certificateToPem(await downloadBuffer(uri, timeoutMs))
      intermediateCache.set(host, pem)
      return pem
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(
    `Could not download intermediate for ${host}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  )
}

/**
 * Default transport: https.request, with AIA chasing on certificate-chain
 * errors. Follows up to 5 redirects (a redirected POST becomes a GET).
 */
export const nodeTransport: HttpTransport = async (request) => {
  let current = request
  for (let hop = 0; hop <= 5; hop += 1) {
    const url = new URL(current.url)
    const port = Number(url.port || (url.protocol === 'http:' ? 80 : 443))
    const timeoutMs = current.timeoutMs ?? FETCH_TIMEOUT_MS
    const cachedPem = intermediateCache.get(url.hostname)
    const ca = cachedPem ? [...tls.rootCertificates, cachedPem] : undefined
    let response: HttpResponse
    try {
      response = await rawRequest(current, ca)
    } catch (error) {
      if (url.protocol !== 'https:' || cachedPem || !CHAIN_ERROR_CODES.has(errorCode(error) ?? '')) {
        throw error
      }
      const pem = await resolveIntermediate(url.hostname, port, timeoutMs)
      response = await rawRequest(current, [...tls.rootCertificates, pem])
    }
    if (response.status >= 300 && response.status < 400 && response.location) {
      current = { url: new URL(response.location, current.url).toString(), method: 'GET', timeoutMs }
      continue
    }
    return response
  }
  throw new Error(`Too many redirects for ${request.url}`)
}

/** One request with retries; never throws. */
export async function fetchPage(
  request: HttpRequest,
  options: { retries?: number; transport?: HttpTransport } = {},
): Promise<PageFetchResult> {
  const retries = options.retries ?? FETCH_RETRIES
  const transport = options.transport ?? nodeTransport
  let lastError: string | undefined
  let lastStatus: number | undefined
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) await sleep(1000 * attempt)
    try {
      const response = await transport(request)
      if (response.status >= 200 && response.status < 300) {
        return { url: request.url, ok: true, status: response.status, html: response.body }
      }
      lastStatus = response.status
      lastError = `HTTP ${response.status}`
    } catch (error) {
      const code = errorCode(error)
      lastError = `${error instanceof Error ? error.message : String(error)}${code ? ` (${code})` : ''}`
    }
  }
  return { url: request.url, ok: false, status: lastStatus, error: lastError ?? 'Unknown fetch failure' }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

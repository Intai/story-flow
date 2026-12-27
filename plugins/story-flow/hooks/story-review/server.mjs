// Serves one story to the browser and carries its comments to the Claude session that started it.
// Comments leave as JSON lines on stdout; the session's turns arrive as JSON lines on stdin.
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { watch } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

import { locateQuote, renderReply, renderStory } from './render.mjs'

const HOST = '127.0.0.1'
const MAX_BODY_BYTES = 64 * 1024
const MAX_MESSAGES = 500
const WATCH_SETTLE_MS = 80
const PAGE_FOLDER = join(dirname(fileURLToPath(import.meta.url)), 'page')
// The page's own files, by the path asked for: no other is served.
const ASSETS = {
  '/page.css': { file: 'page.css', type: 'text/css; charset=utf-8' },
  '/page.js': { file: 'page.js', type: 'text/javascript; charset=utf-8' },
}

class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

// The feature and slice number a name could hold. A ticket ID reads like one, so there may be several.
function sliceReadings(name) {
  return [...name.matchAll(/-(\d+)(?=-.+-story\.md$)/g)]
    .filter(({ index }) => index > 0)
    .map(({ index, 1: number }) => ({ feature: name.slice(0, index), number: Number(number) }))
}

// The story and the slices split from the same feature, in slice order. Slices are numbered from 1,
// so a number without a first slice beside it, such as a ticket's, is not a slice's.
export function selectSlices(names, storyName) {
  const readings = [...new Set([storyName, ...names])].map(name => ({ name, slices: sliceReadings(name) }))
  const slicesOf = feature => readings.filter(({ slices }) => slices.some(slice => slice.feature === feature))
  const hasFirst = feature =>
    readings.some(({ slices }) => slices.some(slice => slice.feature === feature && slice.number === 1))
  const feature = sliceReadings(storyName).find(slice => hasFirst(slice.feature))?.feature
  const slices = feature === undefined ? [] : slicesOf(feature).map(({ name }) => name)

  return [...new Set([storyName, ...slices])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
}

function isSameToken(given, token) {
  const left = Buffer.from(given ?? '')
  const right = Buffer.from(token)

  return left.length === right.length && timingSafeEqual(left, right)
}

async function readBody(request) {
  const pieces = []
  let size = 0

  for await (const piece of request) {
    size += piece.length
    if (size > MAX_BODY_BYTES) throw new RequestError(413, 'The comment is too long.')
    pieces.push(piece)
  }

  try {
    return JSON.parse(Buffer.concat(pieces).toString('utf8'))
  } catch {
    throw new RequestError(400, 'The request is not JSON.')
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

function toLine(value, fallback) {
  return Number.isInteger(value) && value > 0 ? value : fallback
}

export async function startReview({ storyPath, port = 0, token = randomBytes(24).toString('hex'), emit }) {
  const path = resolve(storyPath)
  const folder = dirname(path)
  const storyName = basename(path)
  const clients = new Set()
  let messages = []
  let status = { isWorking: false }
  // Kept by the session, which sends the whole list again whenever one changes.
  let findings = []

  const listStories = async () => selectSlices(await readdir(folder), storyName)

  const broadcast = (event, value) => {
    for (const client of clients) client.write(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`)
  }

  const sendSnapshot = client => client.write(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`)

  const setStatus = next => {
    status = next
    broadcast('status', status)
  }

  const putMessage = message => {
    const isKnown = messages.some(one => one.id === message.id)
    messages = (isKnown ? messages.map(one => (one.id === message.id ? message : one)) : [...messages, message]).slice(
      -MAX_MESSAGES,
    )
    broadcast('message', message)
  }

  const setFindings = next => {
    findings = next
    broadcast('findings', findings)
  }

  const snapshot = () => ({ messages, findings, ...status })

  const receive = event => {
    if (event.type === 'start') {
      const comment = messages.find(message => message.id === event.commentId)
      if (comment !== undefined) putMessage({ ...comment, state: 'sent' })
      else if (event.text) putMessage({ id: randomUUID(), from: 'terminal', text: event.text })
      setStatus({ isWorking: true, since: event.since })
    }

    if (event.type === 'reply') {
      if (event.text) putMessage({ id: randomUUID(), from: 'claude', html: renderReply(event.text) })
      if (event.note) putMessage({ id: randomUUID(), from: 'note', text: event.note })
      setStatus({ isWorking: false })
    }

    if (event.type === 'findings') {
      setFindings(
        event.findings.map(({ quote, ...finding }) => ({
          ...finding,
          detail: renderReply(finding.detail),
          proposal: renderReply(finding.proposal),
          // As the story shows it: a quote copied from the file still holds its markdown.
          quote: quote && { text: quote, html: renderReply(quote) },
        })),
      )
    }

    // The session has cleared its conversation, so the page's starts over with it.
    if (event.type === 'run-started') {
      findings = []
      messages = [
        { id: randomUUID(), from: 'note', text: event.note },
        { id: event.id, from: 'reader', text: event.text, state: 'queued' },
      ]
      for (const client of clients) sendSnapshot(client)
    }

    if (event.type === 'run-failed') {
      if (event.note) putMessage({ id: randomUUID(), from: 'note', text: event.note })
      // A turn may have started meanwhile, and still runs.
      const { isStarting, ...rest } = status
      setStatus(rest)
    }

    if (event.type === 'unsent') {
      const unsent = messages.find(message => message.id === event.id)
      if (unsent !== undefined) putMessage({ ...unsent, state: 'unsent' })
      if (event.note) putMessage({ id: randomUUID(), from: 'note', text: event.note })
    }

    // A dialog the reader opened themselves, with no turn running, is nothing to wait for.
    if (event.type === 'activity' && status.isWorking) setStatus({ ...status, activity: event.text })
    if (event.type === 'waiting' && status.isWorking) setStatus({ ...status, isWaiting: event.isWaiting })
  }

  const readStory = async name => {
    const names = await listStories()

    // Only a name on the list is read, so a request cannot reach any other file.
    if (!names.includes(name)) throw new RequestError(404, 'That file is not part of this story.')

    try {
      return await readFile(join(folder, name), 'utf8')
    } catch {
      throw new RequestError(404, `${name} cannot be read.`)
    }
  }

  const acceptComment = async request => {
    const body = await readBody(request)
    const comment = typeof body?.comment === 'string' ? body.comment.trim() : ''
    const quote = typeof body?.quote === 'string' ? body.quote.trim() : ''
    const name = typeof body?.name === 'string' ? body.name : storyName
    const findingId = typeof body?.findingId === 'string' ? body.findingId : undefined

    if (comment === '') throw new RequestError(400, 'The comment is empty.')

    const markdown = await readStory(name)
    const from = toLine(body.line, undefined)
    const line = from === undefined ? undefined : locateQuote(markdown, quote, from, toLine(body.endLine, from))
    const id = randomUUID()

    putMessage({ id, from: 'reader', text: comment, quote, name, line, state: 'queued' })
    emit({ type: 'comment', id, path: join(folder, name), line, quote, comment, ...(findingId && { findingId }) })

    return { id }
  }

  // A review or an analysis of every slice, as `kind` says.
  const startRun = async kind => {
    const paths = (await listStories()).map(name => join(folder, name))
    const isBusy = status.isWorking || status.isStarting || messages.some(message => message.state === 'queued')

    if (isBusy) throw new RequestError(409, 'Claude is working. Try again when it is done.')

    const id = randomUUID()
    setStatus({ isWorking: false, isStarting: kind })
    emit({ type: kind, id, paths })

    return { id }
  }

  const findFinding = (body, state) => {
    const finding = findings.find(one => one.id === body?.findingId)

    if (finding === undefined) throw new RequestError(404, 'That finding is no longer open.')
    if (finding.state !== state) throw new RequestError(409, 'That finding has already been answered.')

    return finding
  }

  // Changed here at once, ahead of the session's own list, so a second press is refused.
  const moveFinding = (finding, state) => setFindings(findings.map(one => (one === finding ? { ...one, state } : one)))

  const acceptFinding = async request => {
    const finding = findFinding(await readBody(request), 'open')
    const id = randomUUID()

    moveFinding(finding, 'queued')
    putMessage({ id, from: 'reader', text: 'Accept', quote: finding.title, name: finding.file, state: 'queued' })
    emit({ type: 'accept', id, findingId: finding.id })

    return { id }
  }

  const skipFinding = async request => {
    const body = await readBody(request)
    const isUndone = body?.isUndone === true
    const finding = findFinding(body, isUndone ? 'skipped' : 'open')

    moveFinding(finding, isUndone ? 'open' : 'skipped')
    emit({ type: 'skip', findingId: finding.id, isUndone })

    return { id: finding.id }
  }

  const actions = {
    '/comment': acceptComment,
    '/review': () => startRun('review'),
    '/analyze': () => startRun('analyze'),
    '/accept': acceptFinding,
    '/skip': skipFinding,
  }

  const servePage = async response => {
    const nonce = randomBytes(16).toString('base64')
    const page = await readFile(join(PAGE_FOLDER, 'index.html'), 'utf8')

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy':
        `default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'self'; connect-src 'self'; ` +
        `base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    })
    response.end(page.replaceAll('{{nonce}}', nonce))
  }

  const serveAsset = async (response, { file, type }) => {
    const text = await readFile(join(PAGE_FOLDER, file), 'utf8')

    response.writeHead(200, { 'content-type': type })
    response.end(text)
  }

  const serveEvents = (request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', connection: 'keep-alive' })
    response.write('retry: 1000\n\n')
    sendSnapshot(response)
    clients.add(response)
    request.on('close', () => clients.delete(response))
  }

  const route = async (request, response, origin) => {
    const url = new URL(request.url, origin)

    // The exact Host refuses a site that points its own name at this address.
    if (`http://${request.headers.host}` !== origin) throw new RequestError(403, 'Unknown host.')

    // Without the token, which a link in the page does not carry: they hold nothing of the story.
    if (request.method === 'GET' && Object.hasOwn(ASSETS, url.pathname)) {
      return serveAsset(response, ASSETS[url.pathname])
    }
    if (!isSameToken(request.headers['x-story-token'] ?? url.searchParams.get('token'), token)) {
      throw new RequestError(403, 'Open the address printed by /open-story.')
    }

    const wanted = `${request.method} ${url.pathname}`

    if (wanted === 'GET /') return servePage(response)
    if (wanted === 'GET /events') return serveEvents(request, response)
    if (wanted === 'GET /story') {
      const name = url.searchParams.get('name') || storyName
      const html = renderStory(await readStory(name))
      return sendJson(response, 200, { name, names: await listStories(), html })
    }
    if (request.method === 'POST' && Object.hasOwn(actions, url.pathname)) {
      if (request.headers.origin !== origin) throw new RequestError(403, 'Unknown origin.')
      return sendJson(response, 202, await actions[url.pathname](request))
    }

    throw new RequestError(404, 'Not found.')
  }

  const server = createServer((request, response) => {
    response.setHeader('cache-control', 'no-store')
    response.setHeader('referrer-policy', 'no-referrer')
    response.setHeader('x-content-type-options', 'nosniff')
    route(request, response, `http://${HOST}:${server.address().port}`).catch(error => {
      if (response.headersSent) response.end()
      else sendJson(response, error.status ?? 500, { error: error.status ? error.message : 'The story cannot be shown.' })
    })
  })

  const listen = wantedPort =>
    new Promise((done, fail) => {
      server.once('error', fail)
      server.listen(wantedPort, HOST, () => {
        server.off('error', fail)
        done()
      })
    })

  // The last address keeps an open tab, and the draft in it, working; any other will do.
  await listen(port).catch(error => (port === 0 ? Promise.reject(error) : listen(0)))

  // The folder is watched, not the file: an editor often saves by putting a new file in its place.
  let settle
  const watcher = watch(folder, (_, name) => {
    if (name !== null && !name.endsWith('.md')) return
    clearTimeout(settle)
    settle = setTimeout(() => broadcast('story', {}), WATCH_SETTLE_MS)
  })
  watcher.on('error', () => watcher.close())

  const { port: usedPort } = server.address()

  return {
    url: `http://${HOST}:${usedPort}/?token=${token}`,
    port: usedPort,
    token,
    receive,
    close: () => {
      clearTimeout(settle)
      watcher.close()
      for (const client of clients) client.end()
      server.close()
      server.closeAllConnections()
    },
  }
}

function openBrowser(url) {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]]
  const child = spawn(command, args, { stdio: 'ignore', detached: true })

  // Without a browser to open, the address the command printed still works.
  child.on('error', () => {})
  child.unref()
}

async function main() {
  const [storyPath] = process.argv.slice(2)
  const emit = value => process.stdout.write(`${JSON.stringify(value)}\n`)
  const review = await startReview({
    storyPath,
    port: Number(process.env.STORY_REVIEW_PORT) || 0,
    token: process.env.STORY_REVIEW_TOKEN || undefined,
    emit,
  })

  emit({ type: 'ready', url: review.url, port: review.port, token: review.token })
  if (process.env.STORY_REVIEW_OPEN !== 'false') openBrowser(review.url)

  // The session holds stdin open, so its end is the session's: nothing is left running after it.
  const input = createInterface({ input: process.stdin })
  input.on('line', line => {
    try {
      review.receive(JSON.parse(line))
    } catch (error) {
      process.stderr.write(`${error}\n`)
    }
  })
  input.on('close', () => {
    review.close()
    process.exit(0)
  })
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`${error.message}\n`)
    process.exit(1)
  })
}

// Local stand-in for Drive's file download, for the range-read spike page
// (frontend/engine/range-read-spike.html). Serves the files of one folder at Drive's address shape:
//
//   GET /drive/v3/files/NAME?alt=media      the bytes, honouring one `Range: bytes=a-b`
//   GET /drive/v3/files/NAME?fields=size    {"size":"123"}
//   GET /__stats                            what was served since the last reset (JSON)
//   GET /__reset                            clears the stats
//
// What Drive does is not known until it is tried, so each unknown is a switch in the address:
//   expose=0   no Access-Control-Expose-Headers (the page cannot read Content-Range / Accept-Ranges)
//   ranges=0   Range is ignored: 200 and the whole file, no Accept-Ranges
//   delay=MS   wait this long before every answer (a far-away server)
//   auth=1     401 unless the request carries `Authorization: Bearer …` (any value; never logged)
//
// Usage: node serve.mjs FOLDER [PORT]      (PORT defaults to 5186; binds to 127.0.0.1 only)
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'

const [folder, portArg] = process.argv.slice(2)
if (!folder) {
  console.error('usage: node serve.mjs FOLDER [PORT]')
  process.exit(2)
}
const root = path.resolve(folder)
const port = Number(portArg) || 5186

const emptyStats = () => ({ requests: 0, preflights: 0, partial: 0, whole: 0, sizeRequests: 0, refused: 0, bytesSent: 0, largestBody: 0 })
let stats = emptyStats()

function cors(res, expose) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Timing-Allow-Origin', '*')
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
  if (expose) res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length, Content-Encoding')
}

function json(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' })
  res.end(text)
}

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (!m || (m[1] === '' && m[2] === '')) return null
  let start = m[1] === '' ? size - Number(m[2]) : Number(m[1])
  let end = m[1] === '' || m[2] === '' ? size - 1 : Number(m[2])
  start = Math.max(0, start)
  end = Math.min(end, size - 1)
  return start <= end ? { start, end } : 'unsatisfiable'
}

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  const q = url.searchParams
  cors(res, q.get('expose') !== '0')

  if (req.method === 'OPTIONS') {
    stats.preflights += 1
    res.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Range',
      'Access-Control-Max-Age': '600',
    })
    res.end()
    return
  }
  if (url.pathname === '/__stats') return json(res, 200, stats)
  if (url.pathname === '/__reset') {
    stats = emptyStats()
    return json(res, 200, stats)
  }

  const m = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname)
  if (!m || (req.method !== 'GET' && req.method !== 'HEAD')) return json(res, 404, { error: { message: 'not found' } })
  const name = path.basename(decodeURIComponent(m[1]))
  let size
  try {
    const stat = statSync(path.join(root, name))
    if (!stat.isFile()) throw new Error('not a file')
    size = stat.size
  } catch {
    return json(res, 404, { error: { message: 'not found' } })
  }

  const answer = () => {
    stats.requests += 1
    if (q.get('auth') === '1' && !/^Bearer \S+$/.test(req.headers.authorization ?? '')) {
      stats.refused += 1
      return json(res, 401, { error: { message: 'no bearer token' } })
    }
    if (q.get('fields') === 'size') {
      stats.sizeRequests += 1
      return json(res, 200, { size: String(size) })
    }
    if (q.get('alt') !== 'media') return json(res, 400, { error: { message: 'alt=media or fields=size' } })

    const honour = q.get('ranges') !== '0'
    const range = honour ? parseRange(req.headers.range, size) : null
    if (range === 'unsatisfiable') {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` })
      res.end()
      return
    }
    const start = range ? range.start : 0
    const end = range ? range.end : size - 1
    const headers = { 'Content-Type': 'application/pdf', 'Content-Length': end - start + 1, 'Cache-Control': 'no-store' }
    if (honour) headers['Accept-Ranges'] = 'bytes'
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
    res.writeHead(range ? 206 : 200, headers)
    if (range) stats.partial += 1
    else stats.whole += 1
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    let sent = 0
    const body = createReadStream(path.join(root, name), { start, end })
    body.on('data', (chunk) => {
      sent += chunk.length
      stats.bytesSent += chunk.length
      if (sent > stats.largestBody) stats.largestBody = sent
    })
    body.on('error', () => res.destroy())
    res.on('close', () => body.destroy())
    body.pipe(res)
  }
  const delay = Number(q.get('delay')) || 0
  if (delay > 0) setTimeout(answer, delay)
  else answer()
})

server.listen(port, '127.0.0.1', () => {
  console.log(`range-read spike server: http://localhost:${port}/drive/v3/files/NAME?alt=media  (folder ${root})`)
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)))

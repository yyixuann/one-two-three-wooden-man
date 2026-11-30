import { spawn } from 'node:child_process'
import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { SerialPort } from 'serialport'
import { WebSocket, WebSocketServer } from 'ws'
import { DistanceFilter, parseDistance } from './distance.ts'
import { localRtsp } from './rtsp.ts'

const root = resolve('dist')
const portableFfmpeg = resolve('work', 'ffmpeg', 'bin', 'ffmpeg.exe')
const ffmpeg = process.platform === 'win32' && existsSync(portableFfmpeg) ? portableFfmpeg : 'ffmpeg'
const port = Number(process.env.AMEBA_GAME_PORT ?? 8787)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('AMEBA_GAME_PORT must be between 1024 and 65535')
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm'
}
const hosts = new Set(['127.0.0.1:' + port, 'localhost:' + port])
export const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!hosts.has(req.headers.host ?? '') || req.method !== 'GET') {
    res.writeHead(403).end()
    return
  }
  try {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    if (!file.startsWith(root + sep) || !(await stat(file)).isFile()) throw new Error()
    res.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream')
    createReadStream(file).on('error', () => res.destroy()).pipe(res)
  } catch { res.writeHead(404).end('找不到頁面。請先執行 npm run build。') }
})
const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 })
let serialReleased = Promise.resolve()
const origins = new Set([...hosts, '127.0.0.1:5173', 'localhost:5173'].map(host => 'http://' + host))
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/device' || !origins.has(req.headers.origin ?? '') || sockets.clients.size > 0) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    return
  }
  sockets.handleUpgrade(req, socket, head, ws => sockets.emit('connection', ws))
})

sockets.on('connection', ws => {
  let camera: ReturnType<typeof spawn> | undefined
  let serial: SerialPort | undefined
  let serialOpening = false
  let releasePort: (() => void) | undefined
  let latest: Buffer | undefined
  let outstanding = false
  let sequence = 0
  let frameTimer: NodeJS.Timeout | undefined
  const send = (type: string, fields: object) => {
    if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 65536) ws.send(JSON.stringify({ type, ...fields }))
  }
  const status = (device: string, message: string) => send('status', { device, message })
  const flush = () => {
    if (outstanding || !latest || ws.readyState !== WebSocket.OPEN) return
    outstanding = true
    ws.send(latest)
    latest = undefined
  }
  const stopCamera = () => {
    clearTimeout(frameTimer)
    const running = camera
    camera = undefined
    running?.kill()
    latest = undefined
  }
  const stopSerial = () => {
    const port = serial
    const release = releasePort
    serial = undefined
    releasePort = undefined
    if (port?.isOpen) port.close(() => release?.())
  }

  function startCamera(value: string) {
    stopCamera()
    const url = localRtsp(value)
    if (!url) { status('camera', '請輸入本機區網 IPv4 的 RTSP 網址'); return }
    status('camera', '等待 Ameba 影格')
    const child = spawn(ffmpeg, [
      '-hide_banner', '-nostdin', '-loglevel', 'error',
      '-protocol_whitelist', 'rtsp,tcp,rtp', '-rtsp_transport', 'tcp', '-timeout', '5000000',
      '-fflags', 'nobuffer', '-probesize', '1000000', '-analyzeduration', '1000000',
      '-i', url, '-an', '-vf', 'scale=640:-2', '-c:v', 'mjpeg', '-q:v', '5',
      '-fps_mode', 'passthrough', '-f', 'image2pipe', 'pipe:1'
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    camera = child
    let pending = Buffer.alloc(0)
    let connectionError = false
    child.stderr?.on('data', (chunk: Buffer) => {
      if (/connection to tcp:\/\/[^\r\n]+ failed|connection (?:timed out|refused)|no route to host|network is unreachable/i.test(chunk.toString())) {
        connectionError = true
      }
    })
    const watchdog = (ms: number) => {
      clearTimeout(frameTimer)
      frameTimer = setTimeout(() => {
        status('camera', 'Ameba 影像中斷或連線逾時，請確認網址、Wi-Fi 後重連')
        stopCamera()
      }, ms)
    }
    watchdog(12000)
    child.stdout?.on('data', (chunk: Buffer) => {
      if (camera !== child) return
      pending = Buffer.concat([pending, chunk])
      while (pending.length >= 2) {
        const start = pending.indexOf(Buffer.from([0xff, 0xd8]))
        if (start < 0) { pending = pending.subarray(-1); break }
        const end = pending.indexOf(Buffer.from([0xff, 0xd9]), start + 2)
        if (end < 0) {
          pending = pending.length - start > 2_000_000 ? Buffer.alloc(0) : pending.subarray(start)
          break
        }
        if (end + 2 - start <= 2_000_000) {
          const header = Buffer.alloc(12)
          header.writeUInt32BE(++sequence, 0)
          header.writeDoubleBE(Date.now(), 4)
          latest = Buffer.concat([header, pending.subarray(start, end + 2)])
          watchdog(3500)
        }
        pending = pending.subarray(end + 2)
      }
      flush()
    })
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (camera !== child) return
      stopCamera()
      status('camera', error.code === 'ENOENT' ? '找不到 FFmpeg。請安裝並加入 PATH，再重啟本機服務。' : 'FFmpeg 無法啟動')
    })
    child.on('close', () => {
      if (camera !== child) return
      stopCamera()
      status('camera', connectionError ? 'Ameba 影像中斷。無法連上指定的 RTSP IP 或連接埠。' :
        'Ameba 影像中斷。請確認板子正在提供 RTSP 後重連。')
    })
  }

  async function startSerial(path: string) {
    if (serial || serialOpening) { status('serial', '序列埠已有讀取器，重新連線請使用上方連線按鈕'); return }
    if (!/^COM[1-9][0-9]{0,3}$/i.test(path)) { status('serial', '請輸入有效的 Windows COM 埠'); return }
    serialOpening = true
    await serialReleased
    serialOpening = false
    if (ws.readyState !== WebSocket.OPEN) return
    const port = new SerialPort({ path: path.toUpperCase(), baudRate: 115200, autoOpen: false, rtscts: false })
    serial = port
    let release!: () => void
    serialReleased = new Promise<void>(done => { release = done })
    releasePort = release
    const filter = new DistanceFilter()
    let pending = ''
    let overflow = false
    let splitAddress = ''
    port.on('data', (chunk: Buffer) => {
      if (serial !== port) return
      for (const char of chunk.toString('ascii')) {
        if (char !== '\n') {
          if (pending.length < 1024 && !overflow) pending += char
          else overflow = true
          continue
        }
        const line = pending.trim()
        pending = ''
        if (overflow) { overflow = false; continue }
        const url = line.match(/rtsp:\/\/[^\s"<>]+/i)?.[0]
        const portLine = /^\[INFO\]\s+(\d{1,5})$/.exec(line)
        const hint = url ?? (splitAddress && portLine ? splitAddress + portLine[1] : '')
        if (line) splitAddress = url?.endsWith(':') ? url : ''
        if (hint && localRtsp(hint)) send('hint', { url: localRtsp(hint) })
        if (!line.startsWith('{')) continue
        const cm = filter.push(parseDistance(line))
        if (cm !== undefined) send('distance', { cm, receivedAt: Date.now() })
      }
    })
    port.on('close', () => {
      release()
      if (serial !== port) return
      serial = undefined
      send('distance', { cm: null, receivedAt: Date.now() })
      status('serial', path + ' 已中斷，請檢查 USB 並重連')
    })
    port.on('error', () => {
      if (serial !== port) return
      status('serial', path + ' 讀取失敗')
      send('distance', { cm: null, receivedAt: Date.now() })
      stopSerial()
    })
    port.open(error => {
      if (error) release()
      if (serial !== port) { if (port.isOpen) port.close(() => release()); return }
      if (error) {
        serial = undefined
        status('serial', path + ' 開啟失敗：' + error.message)
      } else status('serial', path + ' 已開啟，等待有效距離')
    })
  }

  ws.on('message', (raw, binary) => {
    if (binary) return
    try {
      const message = JSON.parse(raw.toString())
      if (message.type === 'ack' && outstanding) { outstanding = false; flush() }
      if (message.type === 'connect') {
        if (typeof message.url === 'string' && message.url) startCamera(message.url)
        if (typeof message.port === 'string' && message.port) {
          void startSerial(message.port).catch(() => status('serial', '無法初始化序列埠'))
        }
      }
    } catch { status('local', '本機連線指令無效') }
  })
  ws.on('error', () => ws.terminate())
  ws.on('close', () => { stopCamera(); stopSerial() })
})

server.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port))

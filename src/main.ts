import './style.css'
import { Game, fresh, freshDistance, type Input, type Phase } from './game.ts'
import { Motion } from './motion.ts'
import scareDoll from './scare-doll.svg?raw'

document.querySelector('#app')!.innerHTML = `
<header class="mast"><div><p class="kicker">AMB82 MINI ／ 終點監視器</p><h1>別在她回頭時動</h1></div><div class="mode"><label for="mode">影像來源</label><select id="mode"><option value="practice">Ameba 影像練習</option><option value="ameba">Ameba 正式遊戲</option><option value="sim">模擬模式</option></select></div></header>
<main>
  <section class="monitor" aria-label="遊戲監視器">
    <div class="monitor-bar"><span id="feed">AMEBA ／ 即時畫面</span><span id="link" role="status">尚未連線</span></div>
    <div id="viewport">
      <div id="picture" hidden><canvas id="frame" width="640" height="360" aria-label="玩家畫面"></canvas><div id="roi"></div></div>
      <p id="placeholder">等待 Ameba 影像</p>
      <div id="caught" hidden>你動了</div>
    </div>
    <div class="monitor-bar monitor-foot"><span id="fps">— FPS</span><span id="last">最後影格 —</span></div>
  </section>
  <section class="panel" aria-label="遊戲操作">
    <div class="doll-stage" id="dollStage"><div class="doll" aria-hidden="true"><div class="hair"></div><div class="face"><i></i><i></i><b></b></div><div class="collar"></div></div></div>
    <div class="phase"><p id="phaseName" role="status">待命</p><strong id="clock">60</strong><span>秒</span></div>
    <div class="range-readout"><div>超音波測距<strong id="range">—</strong></div><p id="rangeStatus" role="status">序列埠尚未連線</p><p id="personStatus" hidden></p></div>
    <div class="stats"><div>動作分數／門檻<strong id="score">—</strong></div></div>
    <p id="guide">連上 Ameba 與超音波後開始。</p>
    <div class="controls"><button id="start" class="primary">開始</button><button id="reset">重新開始</button></div>
    <div id="simControls" class="controls" hidden><button id="move" aria-pressed="false">模擬移動</button><button id="advance">前進一步</button></div>
    <div class="toggles"><label><input type="checkbox" id="mute">靜音</label><label><input type="checkbox" id="effect" checked>驚嚇效果</label></div>
  </section>
  <section class="settings">
    <details id="settings" open><summary>設定與連線</summary>
      <div id="device"><form id="connect" class="connect"><label>RTSP 網址 <input id="url" placeholder="rtsp://192.168.1.20:554" autocomplete="off"></label><label>序列埠 <input id="port" value="COM3" maxlength="7"></label><button>連線／重連</button><button id="disconnect" type="button">斷線</button></form>
        <p id="serial" role="status">COM3 ／ 115200 尚未連線</p>
        <p>串流延遲會影響判定。畫面顯示本機接收時間與 FPS。</p>
      </div>
      <div class="options">
        <label>影像靈敏度 <input id="sensitivity" type="range" min="0.5" max="3" step="0.1" value="1"><output id="sensitivityValue">1.0</output></label>
        <label>起跑距離（cm，±20） <input id="startingDistance" type="number" min="26" max="400" step="1" value="300"></label>
        <label>距離移動門檻（cm） <input id="distanceThreshold" type="number" min="3" max="80" value="10"></label>
        <label>終點距離（cm） <input id="finish" type="number" min="5" max="350" value="45"></label>
        <label><input type="checkbox" id="mirror">鏡像畫面</label>
        <label>ROI 左界（%） <input id="left" type="range" min="0" max="80" value="16"></label>
        <label>ROI 上界（%） <input id="top" type="range" min="0" max="80" value="12"></label>
        <label>ROI 寬度（%） <input id="width" type="range" min="20" max="100" value="68"></label>
        <label>ROI 高度（%） <input id="height" type="range" min="20" max="100" value="76"></label>
      </div>
      <p>固定鏡頭，讓玩家保持在虛線框內。避免其他人與移動背景進入框內。系統偵測框內的畫面變化。</p>
    </details>
  </section>
</main>
<div id="scare" aria-hidden="true" hidden>
  ${scareDoll}
  <div class="scare-mosaic"></div>
  <div class="scare-noise"></div>
  <div class="scare-caption"><span>訊號異常</span><strong>你動了</strong></div>
</div>`

const by = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const field = (id: string) => by<HTMLInputElement>(id)
const params = new URLSearchParams(location.search)
const suppliedRtsp = params.get('rtsp')
const suppliedPort = params.get('com')
if (suppliedPort && /^COM[1-9]\d{0,3}$/i.test(suppliedPort)) field('port').value = suppliedPort
if (suppliedRtsp?.startsWith('rtsp://')) field('url').value = suppliedRtsp
const canvas = by<HTMLCanvasElement>('frame')
const ctx = canvas.getContext('2d', { alpha: false })!
const motion = new Motion()
const game = new Game()
const signals: Input = { visible: !document.hidden, frameAt: -Infinity, distanceAt: -Infinity, cm: null }
const labels: Record<Phase, string> = {
  READY: '待命', CALIBRATING: '正在校正', GO: '前進', TURNING: '她要回頭了', STOP: '別動',
  PAUSED: '暫停', WIN: '你過關了', LOSE: '遊戲結束'
}
const instructions: Record<Phase, string> = {
  READY: '站在虛線框內，準備好再開始。', CALIBRATING: '請保持靜止約 3 秒。', GO: '朝終點前進。',
  TURNING: '現在停下。', STOP: '保持靜止。', PAUSED: '', WIN: '你抵達終點。', LOSE: ''
}
let sim = false
let simMoving = false
let simFrame = 0
let simCm = 250
let stepUntil = 0
let audio: AudioContext | undefined
let socket: WebSocket | undefined
let socketClosed = Promise.resolve()
let cameraGeneration = 0
let cameraStatus = '尚未連線'
let lastReceived = NaN
let receipts: number[] = []
let frozenUntil = 0
let scareUntil = 0
let currentPhase: Phase = 'READY'
let lastSequence = 0
let personGeneration = 0
let personBusy = false
let lastPersonAttempt = -Infinity
let personError = false
let personStatus = '等待 Ameba 影像'

function clearPerson() {
  personGeneration++
  signals.personAt = -Infinity
  lastPersonAttempt = -Infinity
  personError = false
  personStatus = '等待人物偵測'
}

const getRoi = () => {
  const x = field('left').valueAsNumber / 100
  const y = field('top').valueAsNumber / 100
  return { x, y, width: Math.min(1 - x, field('width').valueAsNumber / 100),
    height: Math.min(1 - y, field('height').valueAsNumber / 100) }
}
function roiChanged() {
  const { x, y, width, height } = getRoi()
  Object.assign(by('roi').style, { left: x * 100 + '%', top: y * 100 + '%',
    width: width * 100 + '%', height: height * 100 + '%' })
  motion.reset(true)
  clearPerson()
  game.pause('影像設定已變更，請重新校正')
}
roiChanged()

function tick(now: number) {
  signals.visible = !document.hidden
  game.tick(now, signals)
  if (game.phase === currentPhase) return
  currentPhase = game.phase
  if (currentPhase === 'STOP' || currentPhase === 'PAUSED') motion.reset(false)
  if (currentPhase === 'GO' || currentPhase === 'STOP') sound(currentPhase === 'GO' ? 210 : 98, 0.15)
}
function sound(frequency: number, length: number) {
  if (!audio || audio.state !== 'running' || field('mute').checked) return
  const oscillator = audio.createOscillator()
  const gain = audio.createGain()
  const now = audio.currentTime
  oscillator.type = 'triangle'
  oscillator.frequency.setValueAtTime(frequency, now)
  gain.gain.setValueAtTime(0.13, now)
  gain.gain.exponentialRampToValueAtTime(0.001, now + length)
  oscillator.connect(gain).connect(audio.destination)
  oscillator.start(now)
  oscillator.stop(now + length)
}

function caught(now: number) {
  if (game.phase === 'LOSE' && game.reason === '你動了' && currentPhase !== 'LOSE') {
    currentPhase = 'LOSE'
    const scare = field('effect').checked
    frozenUntil = now + (scare ? 3000 : 1500)
    if (scare) {
      scareUntil = now + 2200
      sound(57, 0.36)
    }
  }
}
function analyze(at: number) {
  const now = performance.now()
  tick(now)
  signals.frameAt = at
  const calibrating = game.phase === 'CALIBRATING' || (game.cameraOnly && game.phase === 'READY')
  motion.sample(canvas, getRoi(), calibrating, game.phase === 'STOP')
  if (!game.problem(now, signals)) game.image(motion.score, motion.threshold)
  if (game.requireStartingPosition && game.phase === 'READY') void updatePerson(at)
  caught(now)
}

async function updatePerson(at: number) {
  if (personBusy || personError || at - lastPersonAttempt < 450) return
  lastPersonAttempt = at
  personBusy = true
  const generation = personGeneration
  const current = () => generation === personGeneration && game.phase === 'READY' &&
    !document.hidden && fresh(performance.now(), at, 1400)
  try {
    const { loadPersonDetector } = await import('./person.ts')
    const detector = await loadPersonDetector()
    if (!current()) return
    const roi = getRoi()
    const frame = await createImageBitmap(canvas, Math.round(roi.x * canvas.width),
      Math.round(roi.y * canvas.height), Math.round(roi.width * canvas.width),
      Math.round(roi.height * canvas.height))
    try {
      if (!current()) return
      const present = detector.detect(frame).detections.length > 0
      signals.personAt = present ? at : -Infinity
      personStatus = present ? '虛線框內已偵測到人物' : '虛線框內尚未偵測到人物'
    } finally { frame.close() }
  } catch {
    if (generation !== personGeneration) return
    signals.personAt = -Infinity
    personError = true
    personStatus = '人物偵測無法使用，請重連或重新整理'
  } finally {
    personBusy = false
  }
}
function distance(cm: number | null, at: number) {
  const now = performance.now()
  tick(now)
  signals.cm = cm
  signals.distanceAt = at
  if (cm !== null && !game.problem(now, signals)) game.distance(cm, at)
  caught(now)
  tick(now)
}
function clearFeed() {
  signals.frameAt = signals.distanceAt = -Infinity
  signals.cm = null
  receipts = []
  lastReceived = NaN
  lastSequence = 0
  frozenUntil = 0
  scareUntil = 0
  clearPerson()
  motion.reset(true)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
}
function closeSocket() {
  const old = socket
  socket = undefined
  if (old && old.readyState !== WebSocket.CLOSED) {
    socketClosed = new Promise<void>(done => old.addEventListener('close', () => done(), { once: true }))
    old.close()
  }
  clearFeed()
}
let connectAttempt = 0
async function connect() {
  if (sim) return
  const attempt = ++connectAttempt
  game.pause('重新連線後請重新校正')
  closeSocket()
  cameraStatus = '連接本機服務中'
  await socketClosed
  if (attempt !== connectAttempt || sim) return
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/device')
  socket = ws
  ws.binaryType = 'arraybuffer'
  ws.onopen = () => {
    if (socket !== ws) return
    const url = field('url').value.trim()
    const port = game.cameraOnly ? '' : field('port').value.trim()
    cameraStatus = url ? '等待 Ameba 影格' : '請輸入 Ameba RTSP 網址後重連'
    by('serial').textContent = port ? '正在開啟 ' + port : '未指定序列埠'
    ws.send(JSON.stringify({ type: 'connect', url, port }))
  }
  ws.onclose = () => {
    if (socket !== ws) return
    socket = undefined
    clearFeed()
    cameraStatus = '本機連線已中斷。請確認後端正在執行，且其他分頁已斷線。'
    by('serial').textContent = '序列埠連線已結束'
    game.pause('Ameba 影像中斷')
  }
  ws.onerror = () => { if (socket === ws) cameraStatus = '無法連接本機後端' }
  ws.onmessage = async event => {
    if (socket !== ws) return
    if (typeof event.data === 'string') {
      const message = JSON.parse(event.data)
      if (message.type === 'status') {
        if (message.device === 'camera') {
          cameraStatus = message.message
          if (message.message.includes('中斷') || message.message.includes('找不到')) {
            cameraGeneration++
            signals.frameAt = -Infinity
            clearPerson()
            game.pause('Ameba 影像中斷')
          }
        }
        if (message.device === 'serial') by('serial').textContent = message.message
      }
      if (message.type === 'hint' && !field('url').value.trim()) {
        field('url').value = message.url
        cameraStatus = '已由序列埠填入網址，請按重連'
      }
      if (message.type === 'distance') {
        const age = Math.max(0, Date.now() - message.receivedAt)
        distance(message.cm, performance.now() - age)
      }
      return
    }
    try {
      const view = new DataView(event.data as ArrayBuffer)
      if (view.byteLength <= 12) return
      const sequence = view.getUint32(0)
      const received = view.getFloat64(4)
      if (sequence <= lastSequence || document.hidden) return
      lastSequence = sequence
      const now = performance.now()
      lastReceived = received
      receipts.push(now)
      if (now < frozenUntil) {
        const at = now - Math.max(0, Date.now() - received)
        if (fresh(now, at, 1500)) signals.frameAt = at
        return
      }
      const generation = cameraGeneration
      const image = await createImageBitmap(new Blob([view.buffer.slice(12) as ArrayBuffer], { type: 'image/jpeg' }))
      try {
        if (socket !== ws || cameraGeneration !== generation || document.hidden || !fresh(Date.now(), received, 1500)) return
        if (canvas.width !== image.width || canvas.height !== image.height) {
          canvas.width = image.width
          canvas.height = image.height
          by('viewport').style.aspectRatio = image.width + ' / ' + image.height
          motion.reset(false)
        }
        ctx.save()
        if (field('mirror').checked) { ctx.translate(canvas.width, 0); ctx.scale(-1, 1) }
        ctx.drawImage(image, 0, 0)
        ctx.restore()
        cameraStatus = 'Ameba 影像接收中'
        analyze(performance.now() - Math.max(0, Date.now() - received))
      } finally { image.close() }
    } catch {
      cameraStatus = 'JPEG 解碼失敗，請檢查 Ameba 串流'
    } finally {
      if (socket === ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ack' }))
    }
  }
}

function simulation(now: number) {
  const width = canvas.width
  const height = canvas.height
  const moving = simMoving || now < stepUntil
  simFrame++
  const x = width * (moving ? (simFrame % 2 === 0 ? 0.33 : 0.67) : 0.5)
  if (now >= frozenUntil) {
    ctx.fillStyle = '#282a28'
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = '#393833'
    ctx.fillRect(width * 0.18, 0, width * 0.64, height * 0.72)
    ctx.fillStyle = '#191c1b'
    ctx.fillRect(0, height * 0.72, width, height * 0.28)
    const scale = height * (0.3 + (250 - simCm) / 700)
    ctx.fillStyle = '#a5a295'
    ctx.beginPath()
    ctx.arc(x, height * 0.73 - scale * 0.79, scale * 0.19, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#939184'
    ctx.fillRect(x - scale * 0.24, height * 0.73 - scale * 0.57, scale * 0.48, scale * 0.57)
    analyze(now)
  } else signals.frameAt = now
  distance(simCm, now)
}
setInterval(() => { if (sim && !document.hidden) simulation(performance.now()) }, 100)

function render() {
  const now = performance.now()
  tick(now)
  const phase = game.phase
  const live = fresh(now, signals.frameAt, 1500)
  const timedOut = !sim && Number.isFinite(lastReceived) && !live
  receipts = receipts.filter(time => now - time <= 2000)
  const span = receipts.at(-1)! - receipts[0]
  by('fps').textContent = sim ? '模擬畫面' : (live && span > 0 ? ((receipts.length - 1) * 1000 / span).toFixed(1) : '—') + ' FPS'
  by('last').textContent = sim ? '模擬資料' : '最後影格接收 ' + (Number.isFinite(lastReceived) ? new Date(lastReceived).toLocaleTimeString('zh-TW') : '—')
  const linkText = sim ? '模擬運作中' : timedOut && cameraStatus === 'Ameba 影像接收中' ? 'Ameba 影像中斷' : cameraStatus
  if (by('link').textContent !== linkText) by('link').textContent = linkText
  by('picture').hidden = !live && now >= frozenUntil
  by('placeholder').hidden = !by('picture').hidden
  by('placeholder').textContent = timedOut ? 'Ameba 影像中斷' : '等待 Ameba 影像'
  by('caught').hidden = now >= frozenUntil
  by('scare').hidden = now >= scareUntil || !field('effect').checked
  by('dollStage').dataset.phase = phase
  if (by('phaseName').textContent !== labels[phase]) by('phaseName').textContent = labels[phase]
  by('clock').textContent = String(Math.ceil(game.remaining / 1000)).padStart(2, '0')
  const validRange = freshDistance(now, signals)
  by('range').textContent = validRange ? signals.cm!.toFixed(1) + ' cm' : '—'
  const rangeStatus = game.cameraOnly ? '影像練習未使用超音波' :
    sim ? '模擬距離' :
    validRange ? '超音波距離有效' :
    Number.isFinite(signals.distanceAt) ? (fresh(now, signals.distanceAt, 900) ?
      '距離無效或無回波' : '距離資料逾時') : by('serial').textContent
  if (by('rangeStatus').textContent !== rangeStatus) by('rangeStatus').textContent = rangeStatus
  const playerStatus = by('personStatus')
  playerStatus.hidden = !game.requireStartingPosition || phase !== 'READY'
  const personAt = signals.personAt ?? -Infinity
  const playerText = Number.isFinite(personAt) && !fresh(now, personAt, 1400) ?
    '等待新的人物影格' : personStatus
  if (playerStatus.textContent !== playerText) playerStatus.textContent = playerText
  by('score').textContent = live ? motion.score.toFixed(1) + ' ／ ' + motion.threshold.toFixed(1) : '—'
  const problem = game.startProblem(now, signals)
  const stateText = phase === 'READY' && problem ? (problem === '影像中斷' ? '請先連上 Ameba 影像。' : problem) :
    game.reason === '影像中斷' && !sim ? 'Ameba 影像中斷' : game.reason || (game.cameraOnly && phase === 'READY' ?
      '站進虛線框後按開始，立即進入前進階段。撐過 60 秒即過關。' : instructions[phase])
  by('guide').textContent = phase === 'PAUSED' ? stateText + '。恢復後按「重新校正」。' : stateText
  const start = by<HTMLButtonElement>('start')
  start.textContent = phase === 'PAUSED' ? '重新校正' : '開始'
  start.disabled = (phase !== 'READY' && phase !== 'PAUSED') || Boolean(problem)
  const score = by('score')
  score.classList.toggle('alert', live && motion.score > motion.threshold)
  requestAnimationFrame(render)
}
requestAnimationFrame(render)

by('start').onclick = () => {
  const now = performance.now()
  if (game.startProblem(now, signals)) return
  try {
    audio ??= new AudioContext()
    void audio.resume().catch(() => {})
  } catch { /* 音效裝置無法使用時仍可進行遊戲。 */ }
  motion.reset(!(game.cameraOnly && game.phase === 'READY'))
  game.start(now, signals)
  by<HTMLDetailsElement>('settings').open = false
}
function reset(reconnect: boolean) {
  connectAttempt++
  game.reset()
  currentPhase = 'READY'
  clearFeed()
  simCm = 250
  if (sim) {
    canvas.width = 640
    canvas.height = 360
    by('viewport').style.aspectRatio = '16 / 9'
  }
  simMoving = false
  stepUntil = 0
  by('move').setAttribute('aria-pressed', 'false')
  by('move').textContent = '模擬移動'
  if (reconnect && socket) connect()
}
by('reset').onclick = () => reset(true)
const mode = by<HTMLSelectElement>('mode')
function changeMode() {
  sim = mode.value === 'sim'
  game.cameraOnly = mode.value === 'practice'
  game.requireStartingPosition = mode.value === 'ameba'
  closeSocket()
  cameraStatus = '尚未連線'
  by('serial').textContent = '序列埠尚未連線'
  reset(false)
  by('device').hidden = sim
  by('simControls').hidden = !sim
  field('port').closest('label')!.hidden = game.cameraOnly
  by('serial').hidden = game.cameraOnly
  field('startingDistance').closest('label')!.hidden = !game.requireStartingPosition
  field('finish').closest('label')!.hidden = game.cameraOnly
  field('distanceThreshold').closest('label')!.hidden = game.cameraOnly
  by('feed').textContent = sim ? '模擬 ／ 玩家畫面' :
    game.cameraOnly ? 'AMEBA ／ 影像練習' : 'AMEBA ／ 即時畫面'
  by<HTMLDetailsElement>('settings').open = !sim
}
mode.onchange = changeMode
const requestedMode = params.get('mode')
if (requestedMode === 'ameba' || requestedMode === 'sim') mode.value = requestedMode
changeMode()
by('move').onclick = () => {
  simMoving = !simMoving
  by('move').setAttribute('aria-pressed', String(simMoving))
  by('move').textContent = simMoving ? '模擬靜止' : '模擬移動'
}
by('advance').onclick = () => {
  simCm = Math.max(5, simCm - 35)
  stepUntil = performance.now() + 520
}
by<HTMLFormElement>('connect').onsubmit = event => { event.preventDefault(); connect() }
by('disconnect').onclick = () => {
  connectAttempt++
  closeSocket()
  cameraStatus = '已手動斷線'
  by('serial').textContent = '序列埠已斷線'
  game.pause('Ameba 影像中斷')
}
for (const name of ['left', 'top', 'width', 'height', 'mirror']) field(name).oninput = roiChanged
field('sensitivity').oninput = () => {
  motion.sensitivity = field('sensitivity').valueAsNumber
  by('sensitivityValue').textContent = motion.sensitivity.toFixed(1)
  game.pause('靈敏度已變更，請重新校正')
}
for (const name of ['finish', 'distanceThreshold', 'startingDistance'] as const) {
  field(name).onchange = () => {
    const input = field(name)
    if (!input.value || !input.validity.valid) { input.value = String(game[name]); return }
    game[name] = input.valueAsNumber
    game.pause('距離設定已變更，請重新校正')
  }
}
document.addEventListener('visibilitychange', () => {
  signals.visible = !document.hidden
  if (document.hidden) {
    scareUntil = 0
    game.pause('頁面已切到背景')
    signals.frameAt = signals.distanceAt = -Infinity
    clearPerson()
    motion.reset(true)
  }
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') scareUntil = 0
})
window.addEventListener('pagehide', closeSocket)
if (suppliedRtsp?.startsWith('rtsp://') &&
    (game.cameraOnly || (game.requireStartingPosition && suppliedPort === field('port').value))) void connect()

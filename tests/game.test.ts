import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Game, type Input } from '../src/game.ts'
import { DistanceFilter, parseDistance } from '../server/distance.ts'
import { localRtsp } from '../server/rtsp.ts'

const input = (now: number, cm = 200): Input => ({ visible: true, frameAt: now, distanceAt: now, cm })
function enterGo(game: Game, start = 0) {
  game.start(start, input(start))
  for (let frame = 0; frame < 6; frame++) {
    game.tick(start + frame * 300, input(start + frame * 300))
    game.image(0, 2)
  }
  game.tick(start + 3000, input(start + 3000))
  assert.equal(game.phase, 'GO')
}
function enterStop(game: Game) {
  enterGo(game)
  game.tick(5000, input(5000))
  assert.equal(game.phase, 'TURNING')
  game.tick(5800, input(5800))
  assert.equal(game.phase, 'STOP')
}

test('start requires both signals and calibration requires multiple frames', () => {
  const game = new Game(() => 0)
  game.start(0, { ...input(0), frameAt: -Infinity })
  assert.equal(game.phase, 'READY')
  game.start(0, { ...input(0), cm: null })
  assert.equal(game.phase, 'READY')
  game.start(0, input(0))
  game.tick(3000, input(3000))
  assert.equal(game.phase, 'CALIBRATING')
  assert.equal(game.remaining, 60000)
})

test('turning has 800ms of grace and STOP ends before the next GO', () => {
  const game = new Game(() => 0)
  enterGo(game)
  game.tick(4999, input(4999))
  assert.equal(game.phase, 'GO')
  game.tick(5000, input(5000))
  for (let i = 0; i < 5; i++) game.image(20, 2)
  game.tick(5799, input(5799))
  assert.equal(game.phase, 'TURNING')
  game.tick(5800, input(5800))
  assert.equal(game.phase, 'STOP')
  game.image(20, 2)
  assert.equal(game.phase, 'STOP')
  game.tick(7800, input(7800))
  assert.equal(game.phase, 'GO')
})

test('STOP requires three consecutive moving image samples', () => {
  const game = new Game(() => 0)
  enterStop(game)
  for (const score of [10, 10, 0, 10, 10]) game.image(score, 2)
  assert.equal(game.phase, 'STOP')
  game.image(10, 2)
  assert.equal(game.phase, 'LOSE')
  assert.equal(game.reason, '你動了')
})

test('STOP uses new distance baseline and counts only distinct samples', () => {
  const game = new Game(() => 0)
  enterGo(game)
  game.distance(250, 3200)
  game.tick(5000, input(5000))
  game.distance(150, 5100)
  game.tick(5800, input(5800))
  for (const at of [5801, 5901, 6001]) game.distance(130, at)
  for (const [cm, at] of [[100, 6100], [130, 6200], [100, 6300], [100, 6300], [100, 6400]]) game.distance(cm, at)
  assert.equal(game.phase, 'STOP')
  game.distance(100, 6500)
  assert.equal(game.phase, 'LOSE')
})

test('only three fresh valid distance samples in GO can win', () => {
  const game = new Game(() => 0)
  enterGo(game)
  for (const value of [NaN, Infinity, 0, -1, 401]) game.distance(value, 3100)
  assert.equal(game.phase, 'GO')
  game.distance(40, 3200)
  game.distance(40, 3200)
  game.distance(40, 3300)
  assert.equal(game.phase, 'GO')
  game.distance(40, 3400)
  assert.equal(game.phase, 'WIN')
  const stopping = new Game(() => 0)
  enterStop(stopping)
  for (const at of [5900, 6000, 6100, 6200]) stopping.distance(40, at)
  assert.equal(stopping.phase, 'STOP')
})

test('camera timeout, serial timeout and background pause before a terminal decision', () => {
  for (const patch of [{ frameAt: 0 }, { distanceAt: 0 }, { visible: false }, { cm: null }]) {
    const game = new Game(() => 0)
    enterGo(game)
    game.tick(64000, { ...input(64000), ...patch })
    assert.equal(game.phase, 'PAUSED')
    assert.equal(game.remaining, 60000)
    game.start(65000, input(65000))
    assert.equal(game.phase, 'CALIBRATING')
  }
})

test('timeout loses and restart clears countdown, distance evidence and phase', () => {
  const game = new Game(() => 0)
  enterGo(game)
  game.tick(63000, input(63000))
  assert.equal(game.phase, 'LOSE')
  assert.equal(game.remaining, 0)
  game.reset()
  assert.equal(game.phase, 'READY')
  assert.equal(game.remaining, 60000)
  enterGo(game, 64000)
  game.distance(40, 67100)
  game.reset()
  enterGo(game, 68000)
  game.distance(40, 71100)
  game.distance(40, 71200)
  assert.equal(game.phase, 'GO')
})

test('distance rejects malformed JSON, invalid timestamps and out-of-range readings', () => {
  assert.equal(parseDistance('{"type":"distance","cm":123.4,"ms":100}'), 123.4)
  for (const cm of ['null', '0', '401', '1e999', '"30"']) {
    assert.equal(parseDistance('{"type":"distance","cm":' + cm + ',"ms":100}'), null)
  }
  for (const line of ['{}', 'abc', '{"type":"distance","cm":50,"ms":-1}', '{"type":"distance","cm":50,"ms":1.5}', '{"type":"distance","cm":50,"ms":10,"other":0}']) {
    assert.equal(parseDistance(line), null)
  }
})

test('median filter rejects isolated spikes and invalid data clears old history', () => {
  const filter = new DistanceFilter()
  assert.equal(filter.push(100), undefined)
  assert.equal(filter.push(102), undefined)
  assert.equal(filter.push(101), 101)
  assert.equal(filter.push(290), undefined)
  assert.equal(filter.push(101), 101)
  assert.equal(filter.push(21), undefined)
  assert.equal(filter.push(20), undefined)
  assert.equal(filter.push(22), 21)
  assert.equal(filter.push(null), null)
  assert.equal(filter.push(101), undefined)
})

test('RTSP requires a literal private v4 address and a safe path', () => {
  assert.equal(localRtsp('rtsp://192.168.1.20:554'), 'rtsp://192.168.1.20:554/')
  assert.equal(localRtsp('rtsp://172.16.1.20/cam'), 'rtsp://172.16.1.20:554/cam')
  for (const url of ['http://192.168.1.2', 'rtsp://localhost', 'rtsp://8.8.8.8',
    'rtsp://172.15.0.1', 'rtsp://192.168.0.300', 'rtsp://192.168.1.1:0', 'rtsp://192.168.1.1:65536',
    'rtsp://192.168.1.1@1.2.3.4', 'rtsp://192.168.1.1/?x=1', 'rtsp://192.168.001.1']) {
    assert.equal(localRtsp(url), null)
  }
})


test('camera practice starts the countdown immediately with fresh video and no distance', () => {
  const game = new Game(() => 0)
  game.cameraOnly = true
  const image = (now: number): Input => ({ ...input(now), cm: null, distanceAt: -Infinity })
  game.start(0, { ...image(0), frameAt: -Infinity })
  assert.equal(game.phase, 'READY')
  game.start(0, image(0))
  assert.equal(game.phase, 'GO')
  game.tick(1000, image(1000))
  assert.equal(game.remaining, 59000)
  for (const now of [1100, 1200, 1300]) game.distance(10, now)
  assert.equal(game.phase, 'GO')
  game.tick(2000, image(2000))
  assert.equal(game.phase, 'TURNING')
  game.tick(2800, image(2800))
  assert.equal(game.phase, 'STOP')
  game.tick(60000, image(60000))
  assert.equal(game.phase, 'WIN')
})

test('camera practice recalibrates after a stale feed and keeps the movement penalty', () => {
  const game = new Game(() => 0)
  game.cameraOnly = true
  game.start(0, input(0))
  game.tick(1501, { ...input(1501), frameAt: 0, cm: null })
  assert.equal(game.phase, 'PAUSED')
  game.start(2000, input(2000))
  assert.equal(game.phase, 'CALIBRATING')
  for (let i = 0; i < 6; i++) game.image(0, 2)
  game.tick(5000, input(5000))
  assert.equal(game.phase, 'GO')
  game.tick(7000, input(7000))
  assert.equal(game.phase, 'TURNING')
  game.tick(7800, input(7800))
  assert.equal(game.phase, 'STOP')
  for (let i = 0; i < 3; i++) game.image(10, 2)
  assert.equal(game.phase, 'LOSE')
  assert.equal(game.reason, '你動了')
})

test('the formal start checks fresh person presence and the configurable distance band', () => {
  const game = new Game(() => 0)
  game.requireStartingPosition = true
  const player = (at: number, cm: number): Input => ({ ...input(at, cm), personAt: at })
  for (const entry of [
    { ...player(2000, 300), personAt: undefined },
    { ...player(2000, 300), personAt: 599 },
    { ...player(2000, 300), distanceAt: 1099 },
    player(2000, 279.9),
    player(2000, 320.1)
  ]) {
    assert.ok(game.startProblem(2000, entry))
    game.start(2000, entry)
    assert.equal(game.phase, 'READY')
  }
  assert.equal(game.startProblem(2000, player(2000, 280)), '')
  assert.equal(game.startProblem(2000, player(2000, 320)), '')
  game.startingDistance = 200
  assert.ok(game.startProblem(2000, player(2000, 300)))
  game.finish = 180
  assert.ok(game.startProblem(2000, player(2000, 200)))
  game.finish = 45
  game.start(2000, player(2000, 200))
  assert.equal(game.phase, 'CALIBRATING')
  game.tick(4000, { ...player(4000, 200), distanceAt: 2000 })
  assert.equal(game.phase, 'PAUSED')
  game.start(4100, input(4100, 70))
  assert.equal(game.phase, 'CALIBRATING')
})

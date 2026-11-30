export type Phase = 'READY' | 'CALIBRATING' | 'GO' | 'TURNING' | 'STOP' | 'PAUSED' | 'WIN' | 'LOSE'
export const fresh = (now: number, at: number, limit: number) =>
  Number.isFinite(at) && now - at >= 0 && now - at <= limit
export const freshDistance = (now: number, input: Input) =>
  input.cm !== null && Number.isFinite(input.cm) && input.cm >= 2 && input.cm <= 400 &&
  fresh(now, input.distanceAt, 900)
export const startingTolerance = 20

export interface Input {
  visible: boolean
  frameAt: number
  distanceAt: number
  cm: number | null
  personAt?: number
}
export class Game {
  phase: Phase = 'READY'
  remaining = 60_000
  reason = ''
  finish = 45
  distanceThreshold = 10
  startingDistance = 300
  requireStartingPosition = false
  cameraOnly = false
  private last = 0
  private until = 0
  private imageHits = 0
  private distanceHits = 0
  private baseline: number[] = []
  private lastDistanceAt = -Infinity
  private finishHits = 0

  private random: () => number
  private calibrationFrames = 0

  constructor(random = Math.random) { this.random = random }

  reset() {
    this.phase = 'READY'
    this.remaining = 60_000
    this.reason = ''
    this.lastDistanceAt = -Infinity
    this.clearEvidence()
  }

  private clearEvidence() {
    this.imageHits = this.distanceHits = this.finishHits = 0
    this.baseline = []
  }

  problem(now: number, input: Input) {
    if (!input.visible) return '頁面已切到背景'
    if (!fresh(now, input.frameAt, 1500)) return '影像中斷'
    if (!this.cameraOnly && !freshDistance(now, input)) return '距離資料無效或逾時'
    return ''
  }

  startProblem(now: number, input: Input) {
    const problem = this.problem(now, input)
    if (problem || this.phase !== 'READY' || this.cameraOnly || !this.requireStartingPosition) return problem
    if (this.finish >= this.startingDistance - startingTolerance) return '請把終點距離設在起跑範圍之前'
    if (!fresh(now, input.personAt ?? -Infinity, 1400)) return '請讓玩家站在虛線框內，等待人物偵測'
    if (input.cm === null || Math.abs(input.cm - this.startingDistance) > startingTolerance) {
      return '請站在距離設備 ' + this.startingDistance + ' ± ' + startingTolerance + ' cm 的位置'
    }
    return ''
  }

  start(now: number, input: Input) {
    if (this.phase !== 'READY' && this.phase !== 'PAUSED') return
    const problem = this.startProblem(now, input)
    if (problem) { this.reason = problem; return }
    this.clearEvidence()
    this.reason = ''
    this.last = now
    if (this.cameraOnly && this.phase === 'READY') {
      this.enterGo(now)
      return
    }
    this.phase = 'CALIBRATING'
    this.calibrationFrames = 0
    this.until = now + 3000
  }

  private enterGo(now: number) {
    this.phase = 'GO'
    this.until = now + 2000 + this.random() * 3000
  }

  pause(reason: string) {
    if (['READY', 'WIN', 'LOSE'].includes(this.phase)) return
    this.phase = 'PAUSED'
    this.reason = reason
    this.clearEvidence()
  }

  tick(now: number, input: Input) {
    if (['READY', 'PAUSED', 'WIN', 'LOSE'].includes(this.phase)) return
    const problem = this.problem(now, input)
    if (problem) { this.pause(problem); return }
    if (this.phase !== 'CALIBRATING') this.remaining = Math.max(0, this.remaining - (now - this.last))
    this.last = now
    if (!this.remaining) {
      this.phase = this.cameraOnly ? 'WIN' : 'LOSE'
      this.reason = this.cameraOnly ? '你撐過了 60 秒。' : '時間到了'
      return
    }
    if (now < this.until || (this.phase === 'CALIBRATING' && this.calibrationFrames < 6)) return
    this.clearEvidence()
    if (this.phase === 'GO') {
      this.phase = 'TURNING'
      this.until = now + 800
    } else if (this.phase === 'TURNING') {
      this.phase = 'STOP'
      this.until = now + 2000 + this.random() * 2000
    } else {
      this.enterGo(now)
    }
  }

  image(score: number, threshold: number) {
    if (this.phase === 'CALIBRATING') this.calibrationFrames++
    if (this.phase !== 'STOP') return
    this.imageHits = score > threshold ? this.imageHits + 1 : 0
    if (this.imageHits >= 3) this.caught()
  }

  distance(cm: number, at: number) {
    if (this.cameraOnly || !Number.isFinite(cm) || cm < 2 || cm > 400 || at <= this.lastDistanceAt) return
    this.lastDistanceAt = at
    if (this.phase === 'GO') {
      this.finishHits = cm <= this.finish ? this.finishHits + 1 : 0
      if (this.finishHits >= 3) this.phase = 'WIN'
    }
    if (this.phase !== 'STOP') return
    if (this.baseline.length < 3) { this.baseline.push(cm); return }
    const baseline = [...this.baseline].sort((a, b) => a - b)[1]
    this.distanceHits = Math.abs(cm - baseline) > this.distanceThreshold ? this.distanceHits + 1 : 0
    if (this.distanceHits >= 3) this.caught()
  }

  private caught() {
    this.phase = 'LOSE'
    this.reason = '你動了'
  }
}

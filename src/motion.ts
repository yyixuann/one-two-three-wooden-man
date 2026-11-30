const width = 96
const height = 54
export interface Roi { x: number; y: number; width: number; height: number }

export class Motion {
  private thumbnail = document.createElement('canvas')
  private context: CanvasRenderingContext2D
  private previous?: Float32Array
  private reference?: Float32Array
  private stopSamples: Float32Array[] = []
  private noise: number[] = []
  score = 0
  threshold = 3
  sensitivity = 1

  constructor() {
    this.thumbnail.width = width
    this.thumbnail.height = height
    this.context = this.thumbnail.getContext('2d', { willReadFrequently: true })!
  }

  reset(full: boolean) {
    this.previous = this.reference = undefined
    this.stopSamples = []
    this.score = 0
    if (full) this.noise = []
  }

  sample(source: HTMLCanvasElement, roi: Roi, calibrating: boolean, stopping: boolean) {
    this.context.drawImage(source, roi.x * source.width, roi.y * source.height,
      roi.width * source.width, roi.height * source.height, 0, 0, width, height)
    const pixels = this.context.getImageData(0, 0, width, height).data
    const gray = new Float32Array(width * height)
    for (let i = 0; i < gray.length; i++) {
      gray[i] = 0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2]
    }
    const previous = this.previous
    this.previous = gray
    if (stopping && !this.reference) {
      this.stopSamples.push(gray)
      if (this.stopSamples.length === 3) {
        const [a, b, c] = this.stopSamples
        this.reference = a.map((value, i) =>
          value + b[i] + c[i] - Math.min(value, b[i], c[i]) - Math.max(value, b[i], c[i]))
        this.stopSamples = []
      }
      this.score = 0
      return
    }

    this.score = previous ? difference(gray, previous) : 0
    if (stopping && this.reference) this.score = Math.max(this.score, difference(gray, this.reference))
    if (calibrating && this.noise.length < 180) this.noise.push(this.score)
    const ordered = [...this.noise].sort((a, b) => a - b)
    const baseline = ordered[Math.floor(ordered.length * 0.85)] ?? 0
    this.threshold = Math.min(14, Math.max(0.8, (baseline * 2.5 + 2) / this.sensitivity))
  }
}

function difference(current: Float32Array, baseline: Float32Array) {
  let shift = 0
  for (let i = 0; i < current.length; i++) shift += current[i] - baseline[i]
  shift = Math.max(-16, Math.min(16, shift / current.length))
  let total = 0
  for (let i = 0; i < current.length; i++) {
    total += Math.max(0, Math.abs(current[i] - baseline[i] - shift) - 4)
  }
  return 100 * total / (255 * current.length)
}

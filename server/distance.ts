export function parseDistance(line: string): number | null {
  try {
    const value = JSON.parse(line)
    if (!value || value.type !== 'distance' || Object.keys(value).length !== 3 ||
        !Number.isInteger(value.ms) || value.ms < 0 || value.ms > 0xffffffff ||
        !Number.isFinite(value.cm) || value.cm < 2 || value.cm > 400) return null
    return value.cm
  } catch { return null }
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

export class DistanceFilter {
  private values: number[] = []
  private candidate: number[] = []

  push(value: number | null) {
    if (value === null) {
      this.values = []
      this.candidate = []
      return null
    }
    if (this.values.length >= 3 && Math.abs(value - median(this.values)) > 65) {
      if (this.candidate.length && Math.abs(value - median(this.candidate)) > 25) this.candidate = []
      this.candidate.push(value)
      if (this.candidate.length < 3) return undefined
      this.values = this.candidate
      this.candidate = []
      return median(this.values)
    }
    this.candidate = []
    this.values.push(value)
    if (this.values.length > 5) this.values.shift()
    return this.values.length >= 3 ? median(this.values) : undefined
  }
}

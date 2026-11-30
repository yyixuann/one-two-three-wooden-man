export function localRtsp(value: string) {
  const match = /^rtsp:\/\/((?:\d{1,3}\.){3}\d{1,3})(?::([0-9]{1,5}))?(\/[a-zA-Z0-9_./~-]*)?$/.exec(value)
  if (!match) return null
  const ip = match[1].split('.').map(Number)
  const [a, b] = ip
  const port = match[2] ? Number(match[2]) : 554
  if (ip.join('.') !== match[1] || ip.some(part => part > 255) || port < 1 || port > 65535) return null
  if (a !== 10 && !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && b === 168)) return null
  return 'rtsp://' + ip.join('.') + ':' + port + (match[3] ?? '/')
}

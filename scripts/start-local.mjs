import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'

let settings = {}
try {
  settings = JSON.parse(await readFile(new URL('../local-settings.json', import.meta.url), 'utf8'))
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('Expected an object in local-settings.json.')
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}

const home = new URL('http://127.0.0.1:8792/')
const game = new URL(home)
if (typeof settings.rtsp === 'string' && settings.rtsp.startsWith('rtsp://')) {
  game.searchParams.set('rtsp', settings.rtsp)
  if (typeof settings.com === 'string' && /^COM[1-9]\d{0,3}$/i.test(settings.com)) {
    game.searchParams.set('mode', 'ameba')
    game.searchParams.set('com', settings.com)
  }
}

async function gameAvailable() {
  try {
    const response = await fetch(home, { signal: AbortSignal.timeout(1500) })
    return response.ok && (await response.text()).includes('<title>別在她回頭時動</title>')
  } catch {
    return false
  }
}

if (await gameAvailable()) {
  console.log('The game is already running. Use the existing tab or open:')
  console.log(game.href)
} else {
  process.env.AMEBA_GAME_PORT = home.port
  const { server } = await import('../server/index.ts')
  if (!server.listening) await once(server, 'listening')
  if (!await gameAvailable()) {
    server.close()
    throw new Error('The game page could not be loaded. Run npm run build first.')
  }
  console.log(game.href)
  console.log('Keep this window open while playing. Press Ctrl+C to stop the server.')
  if (process.platform === 'win32' && !process.argv.includes('--no-open')) {
    const browser = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Start-Process -FilePath $env:AMEBA_GAME_BROWSER_URL -ErrorAction Stop'
    ], {
      env: { ...process.env, AMEBA_GAME_BROWSER_URL: game.href },
      stdio: 'ignore',
      windowsHide: true
    })
    const showUrl = () => console.error('Open the URL above in your browser.')
    browser.once('error', showUrl)
    browser.once('exit', code => { if (code !== 0) showUrl() })
    browser.unref()
  }
}

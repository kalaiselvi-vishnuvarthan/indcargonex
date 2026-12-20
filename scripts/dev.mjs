import { execSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const root = process.cwd()
const shouldOpenBrowser = process.argv.includes('--open')
const venvPython = path.join(root, 'backend', '.venv', 'Scripts', 'python.exe')
const pythonBin = existsSync(venvPython) ? venvPython : 'python'

function killListenersOnPort(port) {
  if (process.platform !== 'win32') return
  try {
    const out = execSync('netstat -ano -p tcp', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const pids = new Set()
    for (const line of out.split(/\r?\n/)) {
      if (!line.includes(`:${port}`) || !line.includes('LISTENING')) continue
      const parts = line.trim().split(/\s+/)
      const pid = parts[parts.length - 1]
      if (pid && /^\d+$/.test(pid) && Number(pid) > 0 && Number(pid) !== process.pid) {
        pids.add(pid)
      }
    }
    for (const pid of pids) {
      try {
        console.log(`[IndCargoNex] Stopping stale process on port ${port} (PID ${pid})...`)
        execSync(`taskkill /F /T /PID ${pid}`, { stdio: 'ignore' })
      } catch {
        // ignore if already exited
      }
    }
  } catch {
    // ignore netstat errors
  }
}

killListenersOnPort(8001)
killListenersOnPort(5173)

console.log('[IndCargoNex] Starting FastAPI backend on http://127.0.0.1:8001 ...')
const backend = spawn(
  pythonBin,
  ['-m', 'uvicorn', 'main:app', '--app-dir', 'backend', '--host', '127.0.0.1', '--port', '8001'],
  { stdio: 'inherit' },
)

console.log('[IndCargoNex] Starting Vite frontend on http://localhost:5173 ...')
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const frontend = spawn(
  process.execPath,
  [viteBin, '--host', '--port', '5173', '--strictPort'],
  { stdio: 'inherit' },
)

let shuttingDown = false
const killTree = (child) => {
  if (!child || !child.pid || child.killed) return
  if (process.platform === 'win32') {
    try {
      execSync(`taskkill /F /T /PID ${child.pid}`, { stdio: 'ignore' })
      return
    } catch {
      // fallback below
    }
  }
  try {
    child.kill()
  } catch {
    // ignore
  }
}

const shutdown = (code = 0) => {
  if (shuttingDown) return
  shuttingDown = true
  killTree(backend)
  killTree(frontend)
  process.exit(code)
}

const probeUrl = (url) =>
  new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume()
      resolve(Boolean(res.statusCode && res.statusCode < 500))
    })
    req.on('error', () => resolve(false))
    req.setTimeout(1000, () => {
      req.destroy()
      resolve(false)
    })
  })

if (shouldOpenBrowser) {
  ;(async () => {
    for (let i = 0; i < 40; i += 1) {
      if (shuttingDown) return
      const [feOk, beOk] = await Promise.all([
        probeUrl('http://127.0.0.1:5173/'),
        probeUrl('http://127.0.0.1:8001/api/health'),
      ])
      if (feOk && beOk) {
        console.log('[IndCargoNex] Both servers ready — opening http://localhost:5173/ ...')
        if (process.platform === 'win32') {
          spawn('cmd', ['/c', 'start', '', 'http://localhost:5173/'], {
            detached: true,
            stdio: 'ignore',
          }).unref()
        }
        return
      }
      await new Promise((r) => setTimeout(r, 350))
    }
  })()
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

backend.on('error', (err) => {
  console.error(`[IndCargoNex] Failed to start backend (${pythonBin}):`, err.message)
  shutdown(1)
})
frontend.on('error', (err) => {
  console.error('[IndCargoNex] Failed to start frontend:', err.message)
  shutdown(1)
})

frontend.on('exit', (code) => {
  if (!shuttingDown) shutdown(code ?? 0)
})
backend.on('exit', (code) => {
  if (!shuttingDown && code && code !== 0) {
    console.error(`[IndCargoNex] Backend exited with code ${code}.`)
    shutdown(code)
  }
})

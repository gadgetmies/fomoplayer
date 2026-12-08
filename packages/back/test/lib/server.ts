import { spawn } from 'child_process'
import type { ChildProcess } from 'child_process'
import * as net from 'net'
import * as path from 'path'

const BACKEND_ROOT = path.resolve(__dirname, '../..')

const reserveRandomPort = async () =>
  await new Promise<number>((resolve, reject) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Could not reserve random test port')))
        return
      }
      const { port } = address
      server.close((err) => {
        if (err) {
          reject(err)
          return
        }
        resolve(port)
      })
    })
    server.on('error', reject)
  })

// Resolves once something accepts connections on 127.0.0.1:port.
const waitForPort = (port: number, deadline: number) =>
  new Promise<void>((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect(port, '127.0.0.1')
      socket.once('connect', () => {
        socket.destroy()
        resolve()
      })
      socket.once('error', () => {
        socket.destroy()
        if (Date.now() > deadline) reject(new Error(`Nothing listening on port ${port}`))
        else setTimeout(attempt, 50)
      })
    }
    attempt()
  })

// Starts the backend on a free port. Resolves only when the port accepts
// connections: the backend logs "Listening" right after calling listen(), and
// a server that dies after that line would otherwise surface as ECONNREFUSED in
// the first request. If the server exits before the test kills it, its exit
// code, any error lines and its last output are written to stderr so that
// failure names its cause.
//
// The port is reserved by binding and releasing it, so another process can
// take it before the backend listens: the port comes from the ephemeral range,
// which outgoing connections (the browser, database clients) also draw from.
// The backend then exits with EADDRINUSE; start again on a new port.
const PORT_ATTEMPTS = 3

export interface StartServerOptions {
  env?: Record<string, string | undefined>
}

export interface StartedServer {
  server: ChildProcess
  port: number
}

// Set on the error of a backend that exited with EADDRINUSE.
interface StartServerError extends Error {
  addressInUse?: boolean
  port?: number
}

export const startServer = async (options: StartServerOptions = {}): Promise<StartedServer> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await startOnce(options)
    } catch (err) {
      if (!(err as StartServerError).addressInUse || attempt >= PORT_ATTEMPTS) throw err
      process.stderr.write(
        `[test-server] port ${(err as StartServerError).port} was taken (EADDRINUSE); retrying on another port\n`,
      )
    }
  }
}

const startOnce = async ({ env: envOverrides = {} }: StartServerOptions = {}) => {
  const port = await reserveRandomPort()
  const baseUrl = `http://localhost:${port}`
  const deadline = Date.now() + 30000

  return new Promise<StartedServer>((resolve, reject) => {
    const server = spawn('node', ['index.ts'], {
      cwd: BACKEND_ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        API_PORT: String(port),
        // The backend serves the built SPA from the same origin in tests, so
        // browser requests carry Origin=<this port>. Pin FRONTEND_URL so the
        // CORS allowlist accepts it instead of denying with the default 4004.
        FRONTEND_URL: baseUrl,
        API_URL: baseUrl,
        ...envOverrides,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let output = ''
    // Error lines are kept apart from the output tail: the backend keeps
    // logging job scheduling after a fatal error, which pushes the error out
    // of the last 4000 characters.
    let errors = ''
    let partialLine = ''
    let settled = false
    const remember = (data: Buffer) => {
      const text = data.toString()
      output = (output + text).slice(-4000)
      const lines = (partialLine + text).split('\n')
      partialLine = lines.pop()!.slice(-100000)
      for (const line of lines) {
        if (line.includes('"level":"error"')) errors = (errors + line.slice(0, 1000) + '\n').slice(-4000)
      }
    }
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      server.kill()
      reject(err)
    }

    const timeout = setTimeout(() => fail(new Error('Server startup timed out after 30s')), 30000)

    server.stdout.on('data', (data) => {
      remember(data)
      if (!settled && data.toString().includes('Listening')) {
        waitForPort(port, deadline).then(() => {
          if (settled) return
          settled = true
          clearTimeout(timeout)
          // The piped streams are sockets, which have unref().
          ;(server.stdout as unknown as net.Socket).unref()
          ;(server.stderr as unknown as net.Socket).unref()
          server.unref()
          resolve({ server, port })
        }, fail)
      }
    })

    server.stderr.on('data', (data) => {
      remember(data)
      process.stderr.write(data)
    })

    server.on('error', fail)

    server.on('exit', (code, signal) => {
      // A kill by the test (SIGTERM) is the normal end.
      if (signal === 'SIGTERM' || signal === 'SIGKILL') return
      const errorLines = errors ? `Errors:\n${errors}` : ''
      const message = `Test server on port ${port} exited (code ${code}, signal ${signal}). ${errorLines}Last output:\n${output}`
      if (!settled) {
        const err: StartServerError = new Error(message)
        err.addressInUse = errors.includes('EADDRINUSE')
        err.port = port
        fail(err)
      } else process.stderr.write(`${message}\n`)
    })
  })
}

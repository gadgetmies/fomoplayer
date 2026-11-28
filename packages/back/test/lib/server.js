const { spawn } = require('child_process')
const net = require('net')
const path = require('path')

const BACKEND_ROOT = path.resolve(__dirname, '../..')

const reserveRandomPort = async () =>
  await new Promise((resolve, reject) => {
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
const waitForPort = (port, deadline) =>
  new Promise((resolve, reject) => {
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
module.exports.startServer = async (options = {}) => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await startOnce(options)
    } catch (err) {
      if (!err.addressInUse || attempt >= PORT_ATTEMPTS) throw err
      process.stderr.write(`[test-server] port ${err.port} was taken (EADDRINUSE); retrying on another port\n`)
    }
  }
}

const startOnce = async ({ env: envOverrides = {} } = {}) => {
  const port = await reserveRandomPort()
  const baseUrl = `http://localhost:${port}`
  const deadline = Date.now() + 30000

  return new Promise((resolve, reject) => {
    const server = spawn('node', ['index.js'], {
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
    const remember = (data) => {
      const text = data.toString()
      output = (output + text).slice(-4000)
      const lines = (partialLine + text).split('\n')
      partialLine = lines.pop().slice(-100000)
      for (const line of lines) {
        if (line.includes('"level":"error"')) errors = (errors + line.slice(0, 1000) + '\n').slice(-4000)
      }
    }
    const fail = (err) => {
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
          server.stdout.unref()
          server.stderr.unref()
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
        const err = new Error(message)
        err.addressInUse = errors.includes('EADDRINUSE')
        err.port = port
        fail(err)
      } else process.stderr.write(`${message}\n`)
    })
  })
}

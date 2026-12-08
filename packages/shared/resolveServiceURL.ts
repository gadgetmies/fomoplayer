export = (url: string | undefined, ip: string | undefined, port: string | number | undefined, path?: string) => {
  if (url) {
    return url
  }

  if (ip) {
    return `http://${ip}:${port}`
  } else {
    return url || `http://localhost:${port}${path || ''}`
  }
}

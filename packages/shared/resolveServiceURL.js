// @ts-check
/**
 * @param {string | undefined} url
 * @param {string | undefined} ip
 * @param {string | number | undefined} port
 * @param {string} [path]
 * @returns {string | undefined}
 */
module.exports = (url, ip, port, path) => {
  if (url) {
    return url
  }

  if (ip) {
    return `http://${ip}:${port}`
  } else {
    return url || `http://localhost:${port}${path || ''}`
  }
}

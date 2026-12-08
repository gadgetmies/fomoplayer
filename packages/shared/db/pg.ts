import createPgrm from 'pg-using-bluebird'
import loggerFactory = require('../logger')

const logger = loggerFactory(__filename)

const env = {
  dbUrl: process.env.DATABASE_URL_PRIVATE || process.env.DATABASE_URL,
  statementTimeout: process.env.STATEMENT_TIMEOUT,
  ssl: Boolean(process.env.DATABASE_USE_SSL)
    ? {
        rejectUnauthorized: !Boolean(process.env.DATABASE_SELF_SIGNED_CERT),
      }
    : false,
}

const redactUrl = (url: string | undefined) => {
  try {
    const u = new URL(url as string)
    if (u.password) u.password = '***'
    return u.toString()
  } catch {
    return '<unparseable url>'
  }
}
logger.info('Initiating database connection', { dbUrl: redactUrl(env.dbUrl), ssl: env.ssl, statementTimeout: env.statementTimeout })
export = createPgrm(env)

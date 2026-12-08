import winston = require('winston')
import TelegramLogger = require('winston-telegram')

const transports: winston.transport[] = [
  new winston.transports.Console({
    handleExceptions: true,
  }),
]
if (process.env.TELEGRAM_BOT_TOKEN) {
  transports.push(
    new TelegramLogger({
      name: 'error-channel',
      token: process.env.TELEGRAM_BOT_TOKEN,
      chatId: process.env.TELEGRAM_BOT_CHAT_ID as unknown as number, // winston-telegram types it as number; the env var is a string
      level: 'error',
      unique: true,
    }),
  )
}

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.json(),
  transports,
})

export = function (name: string) {
  // set the default moduleName of the child
  return logger.child({ moduleName: name })
}

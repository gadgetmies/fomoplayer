import type { Argv, ArgumentsCamelCase } from 'yargs'
import { FomoPlayerClient } from '../client'

export = [
  {
    command: 'settings',
    describe: 'Manage settings',
    builder: (y: Argv) =>
      y
        .command({
          command: 'get',
          describe: 'Get current settings',
          handler: async () => {
            const settings = await new FomoPlayerClient().getSettings()
            console.log(JSON.stringify(settings, null, 2))
          },
        })
        .command({
          command: 'set-email <email>',
          describe: 'Update email address',
          builder: (y: Argv) => y.positional('email', { type: 'string', describe: 'New email address' }),
          handler: async (a: ArgumentsCamelCase<{ email: string | undefined }>) => {
            await new FomoPlayerClient().setEmail(a.email as string)
            console.log('Done.')
          },
        })
        .demandCommand(),
  },
  {
    command: 'score-weights',
    describe: 'Manage score weights',
    builder: (y: Argv) =>
      y
        .command({
          command: 'get',
          describe: 'Get current score weights',
          handler: async () => {
            const weights = await new FomoPlayerClient().getScoreWeights()
            console.log(JSON.stringify(weights, null, 2))
          },
        })
        .command({
          command: 'set <json>',
          describe: 'Set score weights',
          builder: (y: Argv) => y.positional('json', { type: 'string', describe: 'JSON array of weight objects' }),
          handler: async (a: ArgumentsCamelCase<{ json: string | undefined }>) => {
            const weights = JSON.parse(a.json as string)
            await new FomoPlayerClient().setScoreWeights(weights)
            console.log('Done.')
          },
        })
        .demandCommand(),
  },
]

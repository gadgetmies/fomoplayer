import type { Argv, ArgumentsCamelCase } from 'yargs'
import { FomoPlayerClient } from '../client'
import { printTable } from '../output'

const fieldsOption = <T>(y: Argv<T>) =>
  y.option('fields', {
    type: 'string',
    describe: 'Comma-separated fields to output',
    coerce: (v: string) => (v ? v.split(',') : undefined),
  })

export = {
  command: 'keys',
  describe: 'Manage API keys',
  builder: (y: Argv) =>
    y
      .command({
        command: 'list',
        describe: 'List API keys',
        builder: (y: Argv) => fieldsOption(y),
        handler: async (a: ArgumentsCamelCase<{ fields: string[] | undefined }>) => {
          const rows = await new FomoPlayerClient().listApiKeys()
          printTable(rows, a.fields)
        },
      })
      .command({
        command: 'revoke <id>',
        describe: 'Revoke an API key',
        builder: (y: Argv) => y.positional('id', { type: 'string', describe: 'API key ID' }),
        handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
          await new FomoPlayerClient().revokeApiKey(a.id as string)
          console.log('Done.')
        },
      })
      .demandCommand(),
}

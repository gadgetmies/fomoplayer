import type { Argv, ArgumentsCamelCase, CommandModule } from 'yargs'
import { FomoPlayerClient } from '../client'
import { printTable } from '../output'

const fieldsOption = <T>(y: Argv<T>) =>
  y.option('fields', {
    type: 'string',
    describe: 'Comma-separated fields to output',
    coerce: (v: string) => (v ? v.split(',') : undefined),
  })

export = {
  command: 'notifications',
  describe: 'Manage notifications',
  builder: (y: Argv) =>
    y
      .command({
        command: 'list',
        describe: 'List notifications',
        builder: (y: Argv) => fieldsOption(y),
        handler: async (a: ArgumentsCamelCase<{ fields: string[] | undefined }>) => {
          const rows = await new FomoPlayerClient().getNotifications()
          printTable(rows, a.fields)
        },
      })
      .command({
        command: 'search',
        describe: 'Manage search notifications',
        builder: (y: Argv) =>
          y
            .command({
              command: 'list',
              describe: 'List search notifications',
              builder: (y: Argv) => fieldsOption(y),
              handler: async (a: ArgumentsCamelCase<{ fields: string[] | undefined }>) => {
                const rows = await new FomoPlayerClient().getSearchNotifications()
                printTable(rows, a.fields)
              },
            })
            .command({
              command: 'add <string>',
              describe: 'Add a search notification',
              builder: (y: Argv) =>
                y
                  .positional('string', { type: 'string', describe: 'Search string to notify on' })
                  .option('store', { type: 'string', describe: 'Store to monitor' }),
              handler: async (a: ArgumentsCamelCase<{ string: string | undefined; store: string | undefined }>) => {
                await new FomoPlayerClient().addSearchNotification(a.string as string, a.store)
                console.log('Done.')
              },
            })
            .command({
              command: 'remove <id>',
              describe: 'Remove a search notification',
              builder: (y: Argv) => y.positional('id', { type: 'string', describe: 'Notification ID' }),
              handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
                await new FomoPlayerClient().removeSearchNotification(a.id as string)
                console.log('Done.')
              },
            })
            .demandCommand(),
      } as CommandModule)
      .demandCommand(),
}

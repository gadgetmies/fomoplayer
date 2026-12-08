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
  command: 'ignores',
  describe: 'Manage ignores',
  builder: (y: Argv) =>
    y
      .command({
        command: 'artists',
        describe: 'Manage ignored artists',
        builder: (y: Argv) =>
          y
            .command({
              command: 'list',
              describe: 'List ignored artists',
              builder: (y: Argv) => fieldsOption(y),
              handler: async (a: ArgumentsCamelCase<{ fields: string[] | undefined }>) => {
                const rows = await new FomoPlayerClient().getArtistIgnores()
                printTable(rows, a.fields)
              },
            })
            .command({
              command: 'add <id>',
              describe: 'Ignore an artist',
              builder: (y: Argv) => y.positional('id', { type: 'string', describe: 'Artist ID' }),
              handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
                await new FomoPlayerClient().addArtistIgnore(a.id as string)
                console.log('Done.')
              },
            })
            .command({
              command: 'remove <id>',
              describe: 'Remove an artist ignore',
              builder: (y: Argv) => y.positional('id', { type: 'string', describe: 'Artist ID' }),
              handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
                await new FomoPlayerClient().removeArtistIgnore(a.id as string)
                console.log('Done.')
              },
            })
            .demandCommand(),
      } as CommandModule)
      .command({
        command: 'labels',
        describe: 'Manage ignored labels',
        builder: (y: Argv) =>
          y
            .command({
              command: 'list',
              describe: 'List ignored labels',
              builder: (y: Argv) => fieldsOption(y),
              handler: async (a: ArgumentsCamelCase<{ fields: string[] | undefined }>) => {
                const rows = await new FomoPlayerClient().getLabelIgnores()
                printTable(rows, a.fields)
              },
            })
            .command({
              command: 'add <id>',
              describe: 'Ignore a label',
              builder: (y: Argv) => y.positional('id', { type: 'string', describe: 'Label ID' }),
              handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
                await new FomoPlayerClient().addLabelIgnore(a.id as string)
                console.log('Done.')
              },
            })
            .command({
              command: 'remove <id>',
              describe: 'Remove a label ignore',
              builder: (y: Argv) => y.positional('id', { type: 'string', describe: 'Label ID' }),
              handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
                await new FomoPlayerClient().removeLabelIgnore(a.id as string)
                console.log('Done.')
              },
            })
            .demandCommand(),
      } as CommandModule)
      .command({
        command: 'releases',
        describe: 'Manage ignored releases',
        builder: (y: Argv) =>
          y
            .command({
              command: 'add <id>',
              describe: 'Ignore a release',
              builder: (y: Argv) => y.positional('id', { type: 'string', describe: 'Release ID' }),
              handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
                await new FomoPlayerClient().addReleaseIgnore(a.id as string)
                console.log('Done.')
              },
            })
            .demandCommand(),
      } as CommandModule)
      .demandCommand(),
}

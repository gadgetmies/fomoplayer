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
  command: 'search <type> <query>',
  describe: 'Search tracks, artists, or labels',
  builder: (y: Argv) =>
    fieldsOption(
      y
        .positional('type', {
          type: 'string',
          describe: 'Type to search: tracks, artists, or labels',
          choices: ['tracks', 'artists', 'labels'],
        })
        .positional('query', { type: 'string', describe: 'Search query' }),
    ),
  handler: async (a: ArgumentsCamelCase<{ type: string | undefined; query: string | undefined; fields: string[] | undefined }>) => {
    const rows = await new FomoPlayerClient().search(a.type as string, a.query as string)
    printTable(rows, a.fields)
  },
}

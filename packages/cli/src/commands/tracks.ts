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
  command: 'tracks',
  describe: 'Manage tracks',
  builder: (y: Argv) =>
    y
      .command({
        command: 'list',
        describe: 'List new and recently added tracks',
        builder: (y: Argv) =>
          fieldsOption(
            y
              .option('store', { type: 'string', describe: 'Filter by store' })
              .option('limit', { type: 'number', describe: 'Number of tracks from each list' }),
          ),
        handler: async (a: ArgumentsCamelCase<{ store: string | undefined; limit: number | undefined; fields: string[] | undefined }>) => {
          const { lists } = await new FomoPlayerClient().getTracks({ store: a.store, limit: a.limit })
          printTable([...lists.new.tracks, ...lists.recentlyAdded.tracks], a.fields)
        },
      })
      .command({
        command: 'mark-heard <id>',
        describe: 'Mark a track as heard',
        builder: (y: Argv) => y.positional('id', { type: 'string', describe: 'Track ID' }),
        handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
          const r = await new FomoPlayerClient().markTrackHeard(a.id as string)
          console.log(`Heard at: ${r.heardAt}`)
        },
      })
      .command({
        command: 'mark-heard-all',
        describe: 'Mark all tracks as heard',
        builder: (y: Argv) => y.option('interval', { type: 'string', describe: 'Time interval filter' }),
        handler: async (a: ArgumentsCamelCase<{ interval: string | undefined }>) => {
          const r = await new FomoPlayerClient().markAllHeard(true, a.interval)
          console.log(`Marked ${r.count} tracks heard at ${r.heardAt}`)
        },
      })
      .command({
        command: 'undo-heard',
        describe: 'Undo heard marks since a date',
        builder: (y: Argv) => y.option('since', { type: 'string', demandOption: true, describe: 'ISO date string' }),
        handler: async (a: ArgumentsCamelCase<{ since: string }>) => {
          await new FomoPlayerClient().undoHeard(a.since)
          console.log('Done.')
        },
      })
      .demandCommand(),
}

import type { Argv, ArgumentsCamelCase, CommandModule } from 'yargs'
import { FomoPlayerClient } from '../client'
import { printTable } from '../output'

const fieldsOption = <T>(y: Argv<T>) =>
  y.option('fields', {
    type: 'string',
    describe: 'Comma-separated fields to output',
    coerce: (v: string) => (v ? v.split(',') : undefined),
  })

const makeListCommand = (type: string, fetchMethod: 'getArtistFollows' | 'getLabelFollows' | 'getPlaylistFollows') => ({
  command: 'list',
  describe: `List followed ${type}`,
  builder: (y: Argv) => fieldsOption(y),
  handler: async (a: ArgumentsCamelCase<{ fields: string[] | undefined }>) => {
    const rows = await new FomoPlayerClient()[fetchMethod]()
    printTable(rows, a.fields)
  },
})

const makeAddCommand = (type: string, addMethod: 'addArtistFollows' | 'addLabelFollows' | 'addPlaylistFollows') => ({
  command: 'add <url>',
  describe: `Follow a ${type.replace(/s$/, '')} by URL`,
  builder: (y: Argv) => y.positional('url', { type: 'string', describe: `URL of the ${type.replace(/s$/, '')} to follow` }),
  handler: async (a: ArgumentsCamelCase<{ url: string | undefined }>) => {
    await new FomoPlayerClient()[addMethod]([{ url: a.url as string }])
    console.log('Done.')
  },
})

const makeStarCommand = (typeSingular: string) => ({
  command: 'star <id>',
  describe: `Star a followed ${typeSingular}`,
  builder: (y: Argv) => y.positional('id', { type: 'string', describe: `${typeSingular} ID` }),
  handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
    await new FomoPlayerClient().setFollowStarred(`${typeSingular}s`, a.id as string, true)
    console.log('Done.')
  },
})

const makeUnstarCommand = (typeSingular: string) => ({
  command: 'unstar <id>',
  describe: `Unstar a followed ${typeSingular}`,
  builder: (y: Argv) => y.positional('id', { type: 'string', describe: `${typeSingular} ID` }),
  handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
    await new FomoPlayerClient().setFollowStarred(`${typeSingular}s`, a.id as string, false)
    console.log('Done.')
  },
})

export = {
  command: 'follows',
  describe: 'Manage follows',
  builder: (y: Argv) =>
    y
      .command({
        command: 'artists',
        describe: 'Manage artist follows',
        builder: (y: Argv) =>
          y
            .command(makeListCommand('artists', 'getArtistFollows'))
            .command(makeAddCommand('artists', 'addArtistFollows'))
            .command(makeStarCommand('artist'))
            .command(makeUnstarCommand('artist'))
            .demandCommand(),
      } as CommandModule)
      .command({
        command: 'labels',
        describe: 'Manage label follows',
        builder: (y: Argv) =>
          y
            .command(makeListCommand('labels', 'getLabelFollows'))
            .command(makeAddCommand('labels', 'addLabelFollows'))
            .command(makeStarCommand('label'))
            .command(makeUnstarCommand('label'))
            .demandCommand(),
      } as CommandModule)
      .command({
        command: 'playlists',
        describe: 'Manage playlist follows',
        builder: (y: Argv) =>
          y
            .command(makeListCommand('playlists', 'getPlaylistFollows'))
            .command(makeAddCommand('playlists', 'addPlaylistFollows'))
            .command(makeStarCommand('playlist'))
            .command(makeUnstarCommand('playlist'))
            .demandCommand(),
      } as CommandModule)
      .demandCommand(),
}

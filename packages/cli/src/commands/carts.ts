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
  command: 'carts',
  describe: 'Manage carts',
  builder: (y: Argv) =>
    y
      .command({
        command: 'list',
        describe: 'List all carts',
        builder: (y: Argv) => fieldsOption(y),
        handler: async (a: ArgumentsCamelCase<{ fields: string[] | undefined }>) => {
          const rows = await new FomoPlayerClient().getCarts()
          printTable(rows, a.fields)
        },
      })
      .command({
        command: 'create <name>',
        describe: 'Create a new cart',
        builder: (y: Argv) => y.positional('name', { type: 'string', describe: 'Cart name' }),
        handler: async (a: ArgumentsCamelCase<{ name: string | undefined }>) => {
          const cart = await new FomoPlayerClient().createCart(a.name as string)
          console.log(JSON.stringify(cart, null, 2))
        },
      })
      .command({
        command: 'delete <id>',
        describe: 'Delete a cart',
        builder: (y: Argv) => y.positional('id', { type: 'string', describe: 'Cart ID' }),
        handler: async (a: ArgumentsCamelCase<{ id: string | undefined }>) => {
          await new FomoPlayerClient().deleteCart(a.id as string)
          console.log('Done.')
        },
      })
      .command({
        command: 'tracks',
        describe: 'Manage cart tracks',
        builder: (y: Argv) =>
          y
            .command({
              command: 'list <cart-id>',
              describe: 'List tracks in a cart',
              builder: (y: Argv) =>
                fieldsOption(
                  y
                    .positional('cart-id', { type: 'string', describe: 'Cart ID' })
                    .option('offset', { type: 'number', describe: 'Pagination offset' })
                    .option('limit', { type: 'number', describe: 'Pagination limit' })
                    .option('store', { type: 'string', describe: 'Filter by store' }),
                ),
              handler: async (a: ArgumentsCamelCase<{ 'cart-id': string | undefined; offset: number | undefined; limit: number | undefined; store: string | undefined; fields: string[] | undefined }>) => {
                const tracks = await new FomoPlayerClient().getCartTracks(a['cart-id'] as string, {
                  offset: a.offset,
                  limit: a.limit,
                  store: a.store,
                })
                printTable(tracks, a.fields)
              },
            })
            .demandCommand(),
      } as CommandModule)
      .demandCommand(),
}

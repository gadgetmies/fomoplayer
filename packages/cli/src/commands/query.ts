import type { Argv, ArgumentsCamelCase } from 'yargs'
import { FomoPlayerClient } from '../client'
import { printTable } from '../output'

const fieldsOption = <T>(y: Argv<T>) =>
  y.option('fields', {
    type: 'string',
    describe: 'Comma-separated fields to output',
    coerce: (v: string) => (v ? v.split(',') : undefined),
  })

export = [
  {
    command: 'query <sql>',
    describe: 'Execute a raw SQL query',
    builder: (y: Argv) =>
      fieldsOption(
        y
          .positional('sql', { type: 'string', describe: 'SQL query to execute' })
          .option('schema', { type: 'boolean', describe: 'Show DB schema instead of executing a query' }),
      ),
    handler: async (a: ArgumentsCamelCase<{ sql: string | undefined; schema: boolean | undefined; fields: string[] | undefined }>) => {
      if (a.schema) {
        const schema = await new FomoPlayerClient().getSchema()
        console.log(JSON.stringify(schema, null, 2))
        return
      }
      const result = await new FomoPlayerClient().executeQuery(a.sql as string)
      if (result.truncated) {
        process.stderr.write('Warning: results were truncated\n')
      }
      printTable(result.rows, a.fields)
    },
  },
  {
    command: 'schema',
    describe: 'Show the database schema',
    handler: async () => {
      const schema = await new FomoPlayerClient().getSchema()
      console.log(JSON.stringify(schema, null, 2))
    },
  },
]

// `--name=value` and bare `--flag` arguments into an object; the rest go to `_`.
export const parseArgs = (argv: string[]) => {
  const args: { _: string[]; [name: string]: string | boolean | string[] } = { _: [] }
  for (const arg of argv) {
    const match = arg.match(/^--([^=]+)(?:=(.*))?$/)
    if (match) args[match[1]] = match[2] === undefined ? true : match[2]
    else (args._ as string[]).push(arg)
  }
  return args
}

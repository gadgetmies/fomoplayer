// partial.lenses ships no type declarations. Lenses are plain nested
// arrays/functions whose shape depends on the data they traverse, so they are
// typed loosely here; only the combinators the extension uses are declared.
declare module 'partial.lenses' {
  export type Lens = any
  export const branch: (template: Record<string, Lens>) => Lens
  export const choices: (...optics: Lens[]) => Lens
  export const choose: (fn: (value: any, index: any) => Lens) => Lens
  export function collect(optic: Lens): (data: any) => any[]
  export function collect(optic: Lens, data: any): any[]
  export const cond: (...cases: Lens[]) => Lens
  export const elems: Lens
  export const filter: (predicate: (value: any) => unknown) => Lens
  export function get(optic: Lens): (data: any) => any
  export function get(optic: Lens, data: any): any
  export const ifElse: (predicate: (value: any) => unknown, thenOptic: Lens, elseOptic: Lens) => Lens
  export const multiply: (n: number) => Lens
  export const partsOf: (...optics: Lens[]) => Lens
  export const pick: (template: Record<string, Lens>) => Lens
  export const props: (...keys: string[]) => Lens
  export const reread: (fn: (value: any) => any) => Lens
  export const satisfying: (predicate: (value: any) => unknown) => Lens
  export const values: Lens
  export const when: (predicate: (value: any) => unknown) => Lens
  export const zero: Lens
}

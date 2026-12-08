// partial.lenses ships no type declarations. Lenses are plain nested arrays/functions whose shape depends on the
// data they traverse, so they are typed loosely here; only the combinators the back end uses are declared.
declare module 'partial.lenses' {
  export type Lens = any
  export function modify(optic: Lens, fn: (value: any) => any, data: any): any
  export function modify(optic: Lens, fn: (value: any) => any): (data: any) => any
  export function modify(optic: Lens): (fn: (value: any) => any, data: any) => any
  export const query: (...optics: Lens[]) => Lens
  export const satisfying: (predicate: (value: any) => unknown) => Lens
  export const when: (predicate: (value: any) => unknown) => Lens
  export const props: (...keys: string[]) => Lens
  export const values: Lens
  export const flat: (optic: Lens) => Lens
  export function collect(optic: Lens, data: any): any[]
}

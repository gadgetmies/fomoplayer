// The package ships no type declarations.
declare module 'hsl-to-rgb-for-reals' {
  /** h in degrees (0-360), s and l from 0 to 1; returns [r, g, b] from 0 to 255. */
  function hslToRgb(h: number, s: number, l: number): [number, number, number]
  export = hslToRgb
}

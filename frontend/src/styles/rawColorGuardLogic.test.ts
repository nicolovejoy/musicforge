import { describe, it, expect } from 'vitest'
import { findRawColors, findRaises } from './rawColorGuardLogic'

describe('findRawColors', () => {
  it('finds a palette class with a shade', () => {
    expect(findRawColors('className="text-gray-700"')).toEqual(['text-gray-700'])
  })
  it('finds every prefix family', () => {
    const src = 'from-gray-900 via-sky-400 to-rose-950 border-red-500 ring-blue-300 fill-lime-50 stroke-teal-600 divide-zinc-200 placeholder-pink-400 caret-amber-500 accent-violet-500 outline-cyan-700 decoration-fuchsia-100'
    expect(findRawColors(src)).toHaveLength(13)
  })
  it('keeps an alpha suffix and drops the variant prefix', () => {
    expect(findRawColors('hover:bg-blue-500/20 dark:md:text-sky-400')).toEqual(['bg-blue-500/20', 'text-sky-400'])
  })
  it('finds text-white, text-black, bg-white, bg-black', () => {
    expect(findRawColors('text-white text-black bg-white bg-black')).toEqual(['text-white', 'text-black', 'bg-white', 'bg-black'])
  })
  it('counts text-white with an alpha (it is ink, not a scrim)', () => {
    expect(findRawColors('text-white/60')).toEqual(['text-white/60'])
  })
  it('allows bg-black/NN and bg-white/NN scrims, also under a variant', () => {
    expect(findRawColors('bg-black/50 bg-white/10 hover:bg-black/30 bg-white/[.08]')).toEqual([])
  })
  it('does not match token classes', () => {
    expect(findRawColors('text-ink text-ink-muted bg-chrome text-on-accent border-line bg-panel')).toEqual([])
  })
  it('does not match a longer identifier containing a palette name', () => {
    expect(findRawColors('text-gray-7000 my-text-gray-700 text-grayish-500 text-gray')).toEqual([])
  })
  it('does not match unknown shades', () => {
    expect(findRawColors('text-gray-150 text-red-1000')).toEqual([])
  })
  it('matches inside a template string and a class map', () => {
    const src = 'const c = `px-2 ${on ? "text-green-600" : "text-red-600"}`\nconst m = { a: \'bg-slate-800\' }'
    expect(findRawColors(src)).toEqual(['text-green-600', 'text-red-600', 'bg-slate-800'])
  })
  it('counts the forge ramp, with an alpha and under a variant', () => {
    expect(findRawColors('bg-forge-500/20 hover:border-forge-500/30 text-forge-400')).toEqual(['bg-forge-500/20', 'border-forge-500/30', 'text-forge-400'])
  })
  it('counts a hex arbitrary value, with an alpha and under a variant', () => {
    expect(findRawColors('text-[#8a8375] hover:bg-[#FFF]/50')).toEqual(['text-[#8a8375]', 'bg-[#FFF]/50'])
  })
  it('counts rgb, rgba and hsla arbitrary values', () => {
    expect(findRawColors('text-[rgb(255,128,0)] bg-[rgb(255,128,0)]/70 border-[rgba(0,0,0,0.5)] fill-[hsla(10,50%,50%,0.5)]'))
      .toEqual(['text-[rgb(255,128,0)]', 'bg-[rgb(255,128,0)]/70', 'border-[rgba(0,0,0,0.5)]', 'fill-[hsla(10,50%,50%,0.5)]'])
  })
  it('does not count a var(--mf-…) arbitrary value or an arbitrary size', () => {
    expect(findRawColors('accent-[var(--mf-accent)] text-[var(--mf-text)] text-[19px] bg-[length:200%]')).toEqual([])
  })
  it('counts repeated occurrences', () => {
    expect(findRawColors('text-gray-500 text-gray-500')).toEqual(['text-gray-500', 'text-gray-500'])
  })
})

describe('findRaises', () => {
  const old = { 'a.tsx': 3, 'b.tsx': 2 }
  it('is empty when counts only go down or stay', () => {
    expect(findRaises(old, { 'a.tsx': ['x', 'y'], 'b.tsx': ['x', 'y'] })).toEqual([])
  })
  it('flags a count above its entry', () => {
    expect(findRaises(old, { 'a.tsx': ['text-gray-500', 'text-gray-500', 'bg-red-500', 'text-white'] })).toEqual([
      { file: 'a.tsx', was: 3, now: 4, classes: ['text-gray-500', 'bg-red-500', 'text-white'] },
    ])
  })
  it('flags a file that is new to the list', () => {
    expect(findRaises(old, { 'c.tsx': ['text-white'] })).toEqual([
      { file: 'c.tsx', was: 0, now: 1, classes: ['text-white'] },
    ])
  })
})

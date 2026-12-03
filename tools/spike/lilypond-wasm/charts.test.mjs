import test from 'node:test'
import assert from 'node:assert/strict'
import { wrapperContent } from './charts.mjs'

test('treble wrapper matches the server shape', () => {
  assert.equal(
    wrapperContent({ core: 'A Foggy Day - Ly Core - F.ly', key: 'f', clef: 'treble', params: {} }),
    '%% -*- Mode: LilyPond -*-\n\n\\version "2.24.0"\n\n\\include "english.ly"\n\n' +
      'subtitle = ""\nwhatKey = f\nbassKey = f\nwhatClef = "treble"\n\n' +
      '\\include "../Core/A Foggy Day - Ly Core - F.ly"\n',
  )
})

test('bass clef adds one comma to whatKey and none to bassKey', () => {
  const text = wrapperContent({ core: 'X.ly', key: 'a', clef: 'bass', params: {} })
  assert.match(text, /^whatKey = a,$/m)
  assert.match(text, /^bassKey = a$/m)
  assert.match(text, /^whatClef = "bass"$/m)
})

test('params are sorted; strings are quoted, booleans are Scheme booleans', () => {
  const text = wrapperContent({
    core: 'X.ly', key: 'c', clef: 'treble',
    params: { noIntro: false, hideLyrics: true, alternateChords: 'newreal' },
  })
  assert.match(text, /whatClef = "treble"\nalternateChords = "newreal"\nhideLyrics = ##t\nnoIntro = ##f\n\n\\include/)
})

test('a Core name with an apostrophe, a comma or a quote is included intact', () => {
  assert.match(
    wrapperContent({ core: "Baby, It's Cold Outside - Ly Core - Eb.ly", key: 'ef', clef: 'treble', params: {} }),
    /\\include "\.\.\/Core\/Baby, It's Cold Outside - Ly Core - Eb\.ly"\n$/,
  )
  assert.match(
    wrapperContent({ core: 'Say "Yes" - Ly Core - C.ly', key: 'c', clef: 'treble', params: {} }),
    /\\include "\.\.\/Core\/Say \\"Yes\\" - Ly Core - C\.ly"\n$/,
  )
})

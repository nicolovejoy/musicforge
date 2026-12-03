// Mirrors generate_wrapper_content in /app.py for an explicit written key and clef.
// The spike does not port the concert-to-written or auto-octave arithmetic.
const STRING_PARAMS = new Set(['alternateChords', 'lyricsLanguage', 'singerGender'])

export function wrapperContent({ core, key, clef, params = {} }) {
  const bassKey = key.replace(/,+$/, '')
  const isBass = clef.split('_')[0].split('^')[0] === 'bass'
  const whatKey = isBass ? `${key},` : key
  let paramLines = ''
  for (const name of Object.keys(params).sort()) {
    const value = params[name]
    paramLines += STRING_PARAMS.has(name)
      ? `${name} = "${value}"\n`
      : `${name} = ${value ? '##t' : '##f'}\n`
  }
  const include = `../Core/${core}`.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return (
    '%% -*- Mode: LilyPond -*-\n\n\\version "2.24.0"\n\n\\include "english.ly"\n\n' +
    `subtitle = ""\nwhatKey = ${whatKey}\nbassKey = ${bassKey}\nwhatClef = "${clef}"\n${paramLines}\n` +
    `\\include "${include}"\n`
  )
}

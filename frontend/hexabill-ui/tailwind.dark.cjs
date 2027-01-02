// Dark mode. Light mode keeps the original hex (the var() fallback), so nothing changes there.
// [data-keep-white] (printed-paper previews) resets the vars and stays light.
const plugin = require('tailwindcss/plugin')
const tw = require('tailwindcss/colors')

const CARD = '#17191E'
const PAGE = '#0E0F12'
const GREEN = '#8BE04B'
const HUES = ['red', 'rose', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink']

const parts = (hex) => {
  const h = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
}
const mix = (hex, t) => '#' + parts(hex).map((v, i) => Math.round(v * t + parts(CARD)[i] * (1 - t)).toString(16).padStart(2, '0')).join('')
const ramp = (list) => Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900].map((s, i) => [s, list[i]]))

const greyBg = ramp(['#101216', '#22252C', '#2A2E36', '#3A3F49', '#565C68', '#6B717D', '#4A505B', '#3A3F49', '#2C3038', '#2C3038'])
const greyText = ramp(['#1F2228', '#2A2E36', '#454A54', '#5B616C', '#7A808B', '#9AA0AA', '#B4B9C2', '#D3D6DC', '#E8EAED', '#F3F4F6'])
const greyBorder = ramp(['#20232A', '#24272E', '#2A2E36', '#3A3F49', '#4A505B', '#6B717D', '#6B717D', '#8B919C', '#9AA0AA', '#B4B9C2'])

const dark = {
  bg: {
    white: CARD,
    neutral: greyBg, slate: greyBg, gray: greyBg,
    surface: { DEFAULT: PAGE, card: CARD },
    primary: { 50: mix(GREEN, 0.1), 100: mix(GREEN, 0.18), 200: mix(GREEN, 0.28), 300: mix(GREEN, 0.45), 400: GREEN, 500: GREEN, 600: GREEN, 700: '#7BCB40', 800: mix(GREEN, 0.45), 900: mix(GREEN, 0.3) },
    ...Object.fromEntries(HUES.map((h) => [h, { 50: mix(tw[h][500], 0.12), 100: mix(tw[h][500], 0.2), 200: mix(tw[h][500], 0.3) }])),
  },
  text: {
    black: '#F3F4F6',
    neutral: greyText, slate: greyText, gray: greyText,
    surface: {},
    text: { primary: '#F3F4F6', secondary: '#9AA0AA' },
    ink: { DEFAULT: '#F3F4F6', 2: '#D3D6DC', 3: '#B4B9C2', 4: '#7A808B' },
    primary: { 400: GREEN, 500: GREEN, 600: '#9BE863', 700: '#A8EC78', 800: '#BDF196', 900: '#D2F6B6' },
    success: { DEFAULT: '#5FD07A', fg: '#5FD07A' },
    warning: { fg: '#FBBF24' },
    error: { fg: '#FF7A72' },
    info: { fg: '#6CB4FF' },
    ...Object.fromEntries(HUES.map((h) => [h, { 500: tw[h][400], 600: tw[h][400], 700: tw[h][300], 800: tw[h][200], 900: tw[h][100] }])),
  },
  border: {
    black: '#FFFFFF',
    neutral: greyBorder, slate: greyBorder, gray: greyBorder,
    surface: { border: '#2A2E36' },
    primary: { 100: mix(GREEN, 0.25), 200: mix(GREEN, 0.35), 300: mix(GREEN, 0.5), 500: GREEN, 600: GREEN },
    ...Object.fromEntries(HUES.map((h) => [h, { 100: mix(tw[h][500], 0.3), 200: mix(tw[h][500], 0.4), 300: mix(tw[h][500], 0.55) }])),
  },
}

module.exports = (custom) => {
  const vars = {}
  const reset = {}
  const light = (name, shade) => {
    const base = name === 'white' ? '#ffffff' : name === 'black' ? '#000000' : custom[name] || tw[name]
    return typeof base === 'string' ? base : base[shade]
  }
  const make = (prop, name, shade, value) => {
    const key = `--d-${prop}-${name}-${shade}`
    vars[key] = parts(value).join(' ')
    reset[key] = 'initial'
    return `rgb(var(${key}, ${parts(light(name, shade)).join(' ')}) / <alpha-value>)`
  }
  const build = (prop) => Object.fromEntries(Object.entries(dark[prop]).map(([name, value]) => [
    name,
    typeof value === 'string'
      ? make(prop, name, 'x', value)
      : Object.fromEntries(Object.entries(value).map(([shade, hex]) => [shade, make(prop, name, shade, hex)])),
  ]))
  return {
    extend: { backgroundColor: build('bg'), textColor: build('text'), borderColor: build('border') },
    plugin: plugin(({ addBase }) => addBase({
      '@media screen': {
        'html.dark': { ...vars, colorScheme: 'dark' },
        'html.dark [data-keep-white]': { ...reset, colorScheme: 'light', color: '#1D1D1F' },
      },
    })),
  }
}

// Original transport symbols. Logical pixels are shared by MapLibre,
// the controls and the standalone SVG export. No font icons or external assets.
const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${3 * w}" height="${3 * h}" viewBox="0 0 ${w} ${h}">${body}</svg>`

function marker(ink: string, drawing: string, round = false) {
  const base = round
    ? '<circle cx="16" cy="16" r="14.75"/>'
    : '<rect x="1.25" y="1.25" width="29.5" height="29.5" rx="8"/>'
  return svg(
    32,
    32,
    `<g fill="${ink}" stroke="#fff" stroke-width="2.25">${base}</g><g fill="#fff" color="${ink}">${drawing}</g>`,
  )
}

const coach = `<path d="M7 11Q7 6 12 6h8q5 0 5 5v10q0 2-2 2v3h-4v-3h-6v3H9v-3q-2 0-2-2z"/>
<g fill="currentColor"><rect x="9" y="10" width="14" height="6.5" rx="1.5"/>
<rect x="13" y="7.2" width="6" height="1.45" rx=".7"/>
<circle cx="11" cy="20" r="1.6"/><circle cx="21" cy="20" r="1.6"/></g>`
const train = `<path d="M8 11q0-5 5-5h6q5 0 5 5v7q0 3-3 4l4 4h-4l-1.6-2h-6.8L11 26H7l4-4q-3-1-3-4z"/>
<g fill="currentColor"><rect x="10" y="9" width="12" height="6.5" rx="2"/>
<circle cx="12" cy="18.7" r="1.45"/><circle cx="20" cy="18.7" r="1.45"/></g>`

// The same barricade is used in isolation, in the legend and on work signs.
const barrier = `<path d="M3 5h3v12H3zm11 0h3v12h-3zM1 16h7v2H1zm11 0h7v2h-7z" fill="#674520"/>
<rect x="0" y="2" width="20" height="10" rx="1.7" fill="#674520"/>
<path fill="#ffdf97" d="M1.5 3.5h17v7h-17z"/>
<path fill="#864115" d="M1.5 7 4 3.5h3.8l-5 7H1.5zm5.2 3.5 5-7h3.8l-5 7zm7.7 0 4.1-5.8v5.8z"/>`
const ringInk = { 2: '#335397', 3: '#71538d' }
const label = (x: number, y: number, text: string, color: string) =>
  `<text x="${x}" y="${y}" text-anchor="middle" fill="${color}" font-family="Arial,sans-serif" font-size="12" font-weight="700">${text}</text>`
function shield(r: 2 | 3) {
  return svg(
    44,
    24,
    `<rect x="1" y="1" width="42" height="22" rx="5" stroke="white" stroke-width="2" fill="${ringInk[r]}"/>${label(22, 16, 'VĐ' + r, '#fff')}`,
  )
}
function works(r?: 2 | 3) {
  const start = r ? 39 : 0
  const w = start + 90
  return svg(
    w,
    26,
    `<rect x="1" y="1" width="${w - 2}" height="24" rx="6" fill="#fff9ec" stroke="#fff" stroke-width="2"/>
    <rect x="2" y="2" width="${w - 4}" height="22" rx="5" fill="none" stroke="#b49053"/>
    ${r ? `<path d="M7 2h32v22H7q-5 0-5-5V7q0-5 5-5" fill="${ringInk[r]}"/>${label(21, 17, 'VĐ' + r, '#fff')}` : ''}
    <g transform="translate(${start + 6} 5) scale(.8)">${barrier}</g>
    ${label(start + 54, 17, 'Thi công', '#603d16')}`,
  )
}

export const transportSymbols = {
  terminal: marker('#086e62', coach),
  bus: marker(
    '#087a70',
    `<path d="M10 6h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-5v5h4v2H11v-2h3v-5h-4a2 2 0 0 1-2-2V8q0-2 2-2"/>
    <path fill="currentColor" d="M11 9h10v5H11zM11 15h3v2h-3zM18 15h3v2h-3z"/>`,
    true,
  ),
  metro: marker('#334f92', train),
  ferry: marker(
    '#226b8e',
    `<path d="M14 6h4v2h4l1 6-3-1-.5-2.4h-7L12 13l-3 1 1-6h4zM5 16l11-3.5L27 16l-4 6-3.5-1.5-3.5 1.6-3.5-1.6L9 22z"/>
    <path d="M6 24q3 2 6 0t7 0q4 2 7 0" fill="none" stroke="white" stroke-width="2.4"/>`,
  ),
  interchange: marker('#246872', `<path d="M6 10h13V6l7 6-7 6v-4H6zm20 12H13v4l-7-6 7-6v4h13z"/>`, true),
  route: marker(
    '#a54d24',
    `<path d="M10 22h9a3 3 0 1 0 0-6h-6a3 3 0 1 1 0-6h9" fill="none" stroke="#fff" stroke-width="3"/>
    <circle cx="9" cy="22" r="3.6"/><circle cx="23" cy="10" r="3.6"/>`,
  ),
  axis: marker(
    '#365169',
    `<path d="M10 6h3L9 26H5zm9 0h3l5 20h-4zM15 6h2v5h-2zm-.25 8h2.5v5h-2.5zm-.25 8h3v4h-3z"/>`,
  ),
  bridge: marker(
    '#46647b',
    `<path d="M8 7h3v17H8zM21 7h3v17h-3zM5 17h22v3H5z"/>
    <path d="m5 16 4-6q7 10 14 0l4 6" fill="none" stroke="white" stroke-width="2.3"/>`,
  ),
  expressway: marker(
    '#74658b',
    `<path d="M11 6h3l-3 20H6zm7 0h3l5 20h-5zM5 12h22v3H5z"/><path fill="currentColor" d="M8 15h5v1.6H8zm11 0h5v1.6h-5z"/>`,
  ),
  ring: marker(
    '#3e7293',
    `<g fill="none" stroke="#fff"><circle cx="16" cy="16" r="9" stroke-width="2.5"/>
    <circle cx="16" cy="16" r="4.5" stroke-width="2.5"/><path d="M16 4v7m0 10v7M4 16h7m10 0h7" stroke-width="2.5"/></g>`,
  ),
  works: marker('#ffe1a4', `<g transform="translate(5 5) scale(1.1)">${barrier}</g>`),
  review: marker(
    '#464f5a',
    `<circle cx="14" cy="14" r="7" fill="none" stroke="#fff" stroke-width="3"/><path d="m18 20 6 6 2-2-6-6zM13 9h2v6h-2zm0 7h2v2h-2z"/>`,
  ),
  'ring-2': shield(2),
  'ring-3': shield(3),
  'works-2': works(2),
  'works-3': works(3),
  'works-small': works(),
} as const
export type TransportSymbol = keyof typeof transportSymbols
export const symbolUrl = (name: TransportSymbol) =>
  'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(transportSymbols[name])

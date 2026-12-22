import { StrandTiles } from './strand-tiles'

const graph = fetch('/data/strands.json?v=2').then(async (response) => {
  if (!response.ok) throw new Error('Không mở được mạng tuyến')
  return new StrandTiles(await response.json())
})
self.onmessage = async (event) => {
  const { id, z, x, y, config, route, section } = event.data
  try {
    const src = await graph
    if (section) {
      self.postMessage({ id, section: true, result: src.sectionAt(section.xy, section.codes, config) })
      return
    }
    if (route) {
      self.postMessage({ route, paths: src.centerlines(route) })
      return
    }
    const bytes = src.tile(z, x, y, config)
    self.postMessage({ id, data: bytes.buffer }, { transfer: [bytes.buffer] })
  } catch (e) {
    self.postMessage({ id, route, section: !!section, error: String(e) })
  }
}

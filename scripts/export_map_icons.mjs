// node --experimental-strip-types scripts/export_map_icons.mjs <new output directory>
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { transportSymbols } from '../src/transport-symbols.ts'

if (!process.argv[2]) throw new Error('Specify a new folder for the SVG files and gallery')
const out = resolve(process.argv[2])
const names = {
  terminal: 'Bến xe',
  bus: 'Trạm buýt',
  metro: 'Ga metro',
  ferry: 'Bến buýt sông',
  interchange: 'Trung chuyển',
  route: 'Lộ trình',
  axis: 'Trục chính',
  bridge: 'Cầu',
  expressway: 'Cao tốc',
  ring: 'Vành đai',
  works: 'Thi công',
  review: 'Cần rà soát',
  'ring-2': 'Vành đai 2',
  'ring-3': 'Vành đai 3',
  'works-2': 'Thi công VĐ2',
  'works-3': 'Thi công VĐ3',
  'works-small': 'Thi công · gọn',
}
mkdirSync(out)
mkdirSync(join(out, 'SVG'))
let icons = '',
  signs = ''
for (const [key, svg] of Object.entries(transportSymbols)) {
  if (!names[key]) throw new Error('Missing symbol label for ' + key)
  writeFileSync(join(out, 'SVG', key + '.svg'), svg + '\n', { flag: 'wx' })
  const sample = `<article>
    <img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}" alt="${names[key]}" />
    <div><strong>${names[key]}</strong><a href="SVG/${key}.svg" download>SVG</a>
    <button data-name="${key}" type="button" aria-label="Tải PNG ${names[key]}">PNG</button></div>
  </article>`
  if (key.includes('-')) signs += sample
  else icons += sample
}
writeFileSync(
  join(out, 'index.html'),
  `<!doctype html>
<html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ký hiệu bản đồ giao thông TP.HCM</title>
<style>
*{box-sizing:border-box}
body{margin:auto;max-width:1160px;padding:46px 42px;color:#193746;font:15px/1.5 "Segoe UI",Arial,sans-serif}
header{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
h1{font-size:32px;margin:0;font-weight:670;letter-spacing:-1.1px}
small{color:#046c66;font-size:14px;font-weight:650}
h2{font-size:17px;margin:30px 0 8px;color:#405769}
section{display:grid;grid-template-columns:repeat(4,1fr);column-gap:26px}
article{display:flex;align-items:center;gap:14px;padding:20px 0;border-top:1px solid #d9e3e5;min-width:0}
strong{display:block;font-weight:650}
img{width:51px;display:block}
a,button{font:600 12px/1.8 "Segoe UI",Arial,sans-serif;letter-spacing:.04em;color:#356778;
cursor:pointer;padding:4px 6px 4px 0;border:0;background:none;text-decoration:underline;text-underline-offset:3px}
a:hover,button:hover{color:#994310}
.signs{grid-template-columns: 1fr 1fr 1.3fr 1.3fr 1fr;background:#f1f5f5;border-radius:10px;gap:0}
.signs article{display:grid;justify-items:center;grid-template-rows:44px auto;gap:10px;text-align:center;border:0}
.signs img{height:31px;width:auto;max-width:calc(100% - 12px)}
@media(max-width:850px){body{padding:20px}h1{font-size:24px}section,.signs{grid-template-columns:1fr 1fr;column-gap:12px}article{gap:6px;font-size:14px}img{width:38px}.signs img{height:26px}}
</style>
<header><h1>Ký hiệu bản đồ giao thông</h1><small>Buýt TP.HCM</small></header>
<h2>Điểm dừng, hạ tầng và lộ trình</h2><section>${icons}</section>
<h2>Biển vành đai và đoạn thi công</h2><section class="signs">${signs}</section>
<script>
for (const button of document.querySelectorAll('button')) {
  button.onclick = async () => {
    const image = button.closest('article').querySelector('img')
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext('2d').drawImage(image,0,0)
    const link=document.createElement('a')
    link.href=canvas.toDataURL('image/png')
    link.download=button.dataset.name+'.png'
    link.click()
  }
}
</script></html>`,
  { flag: 'wx' },
)
console.log(Object.keys(transportSymbols).length, 'symbols exported to', out)

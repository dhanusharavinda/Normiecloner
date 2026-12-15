import { PNG } from 'pngjs'

// An older Samsy export captured the canvas at three widths but omitted
// the required VRM avatar. Only use its real stills when all three decode.
// Never execute the incomplete scene or interpolate HTML from the archive.
const model = '/vrm/owo7.vrm'
const art = (width) => '/assets/canvas-0-4-' + width + '.png'
const widths = [1440, 1024, 390]

function usable(bytes, width) {
  if (bytes.length < 33 || bytes.toString('ascii', 12, 16) !== 'IHDR') return false
  const height = bytes.readUInt32BE(20)
  if (bytes.readUInt32BE(16) !== width || height < 300 || height > 1536) return false
  const { data } = PNG.sync.read(bytes)
  let visible = 0
  for (let i = 4; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue
    const delta =
      Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2])
    if (delta > 64 && ++visible >= (width * height) / 200) return true
  }
  return false
}

export async function savedSceneStill(entries, routes, readBytes) {
  if (!entries.has('public/models/cyberfix.glb') || entries.has('public' + model) || routes.has(model)) return
  if (!widths.every((w) => entries.has('public' + art(w)) && !routes.has(art(w)))) return
  try {
    const tour = (await readBytes('TOUR.md', 65536)).toString()
    if (!/^- https:\/\/samsy\.ninja\/ → \/ ·/m.test(tour)) return
    const { summary } = JSON.parse((await readBytes('quality.json', 4194304)).toString())
    if (
      summary?.build !== 'passed' ||
      !summary.canvas ||
      !Array.isArray(summary.missing) ||
      !summary.missing.includes(model)
    )
      return
    for (const width of widths) if (!usable(await readBytes('public' + art(width), 2_500_000), width)) return
  } catch {
    return
  }
  return Buffer.from(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Portfolio</title>
<style>
body{margin:0;background:#171516;color:#fff;font:500 16px/1.35 system-ui,sans-serif}
main{position:relative;min-height:100svh;isolation:isolate}
img{position:absolute;width:100%;height:100%;inset:0;object-fit:cover;z-index:-1}
header{padding:clamp(20px,5vw,76px);overflow-wrap:anywhere;text-shadow:0 1px 5px #000}
h1{font-size:clamp(32px,5vw,80px);margin:0;line-height:1.04;letter-spacing:-.04em}
p{font-size:clamp(16px,2vw,28px);margin:12px 0 0}
</style></head>
<body><main><picture>
<source media="(max-width:600px)" srcset="${art(390)}">
<source media="(max-width:1150px)" srcset="${art(1024)}">
<img src="${art(1440)}" alt="Saved artwork">
</picture><header><h1>Your name</h1><p>Your headline</p></header></main></body></html>`)
}

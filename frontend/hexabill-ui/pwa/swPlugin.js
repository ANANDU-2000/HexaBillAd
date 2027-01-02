import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sw.template.js')
const SKIP = /(^|\/)(video\/|README)|\.(map|md|mp4|webm)$/i

export function buildServiceWorker (files, template = fs.readFileSync(TEMPLATE, 'utf8')) {
  // files: [{ name, source }] for everything the build writes
  const kept = files.filter((f) => !SKIP.test(f.name) && f.name !== 'sw.js')
    .sort((a, b) => a.name.localeCompare(b.name))
  const hash = crypto.createHash('sha256').update(template)
  for (const f of kept) hash.update(f.name).update(f.source ?? '')
  return template
    .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12)))
    .replace('= __FILES__', () => `= ${JSON.stringify(kept.map((f) => `/${f.name}`))}`)
}

const readDir = (dir, prefix = '') => !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (
  e.isDirectory()
    ? readDir(path.join(dir, e.name), `${prefix}${e.name}/`)
    : [{ name: `${prefix}${e.name}`, source: fs.readFileSync(path.join(dir, e.name)) }]
))

export default function serviceWorkerPlugin () {
  let publicDir = ''
  return {
    name: 'hexabill-service-worker',
    apply: 'build',
    configResolved (config) { publicDir = config.publicDir },
    generateBundle: {
      order: 'post',
      handler (_options, bundle) {
        const built = Object.values(bundle).map((f) => ({ name: f.fileName, source: f.type === 'chunk' ? f.code : f.source }))
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: buildServiceWorker([...built, ...readDir(publicDir)]) })
      },
    },
  }
}

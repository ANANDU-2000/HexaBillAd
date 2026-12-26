// Copies the shared launcher page and app settings into generated/ so they ship inside the app.
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const appsDir = path.resolve(root, '..')
const out = path.join(root, 'generated')

fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
fs.cpSync(path.join(appsDir, 'launcher'), path.join(out, 'launcher'), { recursive: true })
fs.copyFileSync(path.join(appsDir, 'app-config.json'), path.join(out, 'app-config.json'))
console.log('prepared', path.relative(process.cwd(), out))

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// After the build, write the list of built files into dist/sw.js so the
// service worker can store the whole app for offline use.
function offlinePrecache() {
  let outDir = 'dist'
  return {
    name: 'offline-precache',
    apply: 'build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir) },
    closeBundle() {
      const swFile = path.join(outDir, 'sw.js')
      if (!fs.existsSync(swFile)) return
      const files = []
      const walk = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, e.name)
          if (e.isDirectory()) walk(full)
          else files.push('/' + path.relative(outDir, full).split(path.sep).join('/'))
        }
      }
      walk(outDir)
      const list = files.filter((f) => f !== '/sw.js' && f !== '/_redirects' && !f.endsWith('.map')).sort()
      const hash = crypto.createHash('sha1')
      for (const f of list) hash.update(f + fs.statSync(path.join(outDir, f)).size)
      const version = hash.digest('hex').slice(0, 12)
      const sw = fs.readFileSync(swFile, 'utf8')
        .replace('const VERSION = "dev";', `const VERSION = ${JSON.stringify(version)};`)
        .replace('const PRECACHE = [];', `const PRECACHE = ${JSON.stringify(list)};`)
      fs.writeFileSync(swFile, sw)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), offlinePrecache()],
})

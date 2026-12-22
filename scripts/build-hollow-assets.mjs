#!/usr/bin/env node
/**
 * Prepares public/hollow from Hollow-source: textures, simplified meshes and the
 * music cues. Only needed after changing Hollow-source/assets or a score.
 * The mesh simplifier lives in Hollow-source, so run `npm ci` there first (or
 * point HOLLOW_MODULES at another install).
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readMesh } from '../src/hollow/scans.js'
import { sampleRate } from '../src/hollow/score.js'
import { arrivalLoop, cabinCue, lanternCue } from '../src/hollow/arrival-score.js'
import { gustCue, stormLoop } from '../src/hollow/storm-score.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'Hollow-source/assets')
const out = path.join(root, 'public/hollow')
const modules = process.env.HOLLOW_MODULES ?? path.join(root, 'Hollow-source')
const { MeshoptSimplifier: opt } = await import(
  pathToFileURL(createRequire(path.join(modules, 'package.json')).resolve('meshoptimizer'))
)
await opt.ready
fs.mkdirSync(out, { recursive: true })

for (const file of fs.readdirSync(source)) {
  if (file.endsWith('.webp')) fs.copyFileSync(path.join(source, file), path.join(out, file))
}

// Same budgets as Hollow-source/build.mjs.
const budgets = { rock: [2350, 285], stump: [5350, 570], fern: [970, 200] }
for (const [key, [near, far]] of Object.entries(budgets)) {
  const doc = JSON.parse(fs.readFileSync(path.join(source, `${key}.gltf`)))
  const data = fs.readFileSync(path.join(source, `${key}.bin`))
  for (const mesh of doc.meshes) {
    const { positions, uvs, indices } = readMesh(doc, data, mesh)
    const simplify = (budget, error) => {
      const [result] = opt.simplifyWithAttributes(
        new Uint32Array(indices), positions, 3, uvs, 2, [0.06, 0.06], null,
        Math.min(indices.length, budget * 3), error, ['Prune'],
      )
      return Buffer.from(new Uint16Array(result).buffer).toString('base64')
    }
    mesh.near = simplify(near, 0.004)
    mesh.far = simplify(far, 0.028)
  }
  fs.writeFileSync(path.join(out, `${key}.json`), JSON.stringify(doc))
  fs.copyFileSync(path.join(source, `${key}.bin`), path.join(out, `${key}.bin`))
}

/** @param sound one channel of samples, or a list of them */
function wav(name, sound) {
  const channels = Array.isArray(sound) ? sound : [sound]
  const n = channels.length
  const size = channels[0].length * n * 2
  const buffer = Buffer.alloc(44 + size)
  buffer.write('RIFF', 0); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(n, 22)
  buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * 2 * n, 28)
  buffer.writeUInt16LE(2 * n, 32); buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36); buffer.writeUInt32LE(size, 40)
  channels.forEach((samples, c) => samples.forEach((v, i) =>
    buffer.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, v))), 44 + (i * n + c) * 2)))
  fs.writeFileSync(path.join(out, name), buffer)
}
wav('arrival.wav', arrivalLoop())
wav('lantern.wav', lanternCue())
wav('cabin.wav', cabinCue())
wav('storm.wav', stormLoop())
wav('storm-inside.wav', stormLoop(true))
wav('gust.wav', gustCue())
console.log('Wrote', out)

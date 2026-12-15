import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { before, beforeEach, after } from 'node:test'
import { newBag } from '../shared/items.ts'
import type { State } from '../shared/net.ts'
import { initialRuins, sites } from '../shared/ruins.ts'
import { camp, gates, salvage } from '../shared/world.ts'
import { Chapters, completed } from '../src/chapters.ts'
import { filmQuality } from '../src/film-source.ts'
import { growth } from '../src/growth.ts'

const storage = new Map<string, string>()
const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
before(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
  })
})
beforeEach(() => storage.clear())
after(() => {
  if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})

const mountain = (): State => ({
  total: 400, dug: 0, elapsed: 0, version: 1, ruins: initialRuins(),
  projects: {
    round: 1, totals: [100, 100, 100, 100], dug: [0, 0, 0, 0], targets: [-1, -1, -1, -1],
    learned: Array(4).fill(true), done: Array(12).fill(false),
  },
})

test('approaching a gate can prime its film without triggering it or marking it seen', () => {
  const log = new Chapters(11, 'ABCDEF', 1)
  const s = mountain(), [x, y, z] = gates[0]
  assert.equal(log.next(s, [x, y + 18, z], 20), 0)
  assert.equal(log.next(s, [x, y + 18, z]), -1)
  assert.equal(log.next(s, gates[0]), 0)
  log.remember(0)
  assert.equal(log.next(s, [x, y + 18, z], 20), -1)
})

test('film quality honours weak connections and only sends the original on fast links', () => {
  assert.equal(filmQuality(), '/hd')
  assert.equal(filmQuality({ downlink: 10 }, 17), '')
  assert.equal(filmQuality({ downlink: 10 }, 5), '/hd')
  assert.equal(filmQuality({ downlink: 10 }, 2), '/lite')
  for (const connection of [{ saveData: true }, { effectiveType: '3g' }, { rtt: 500 }, { downlink: 1 }])
    assert.equal(filmQuality(connection, 20), '/lite')
})

test('each entrance and inner chamber shares one arrival and one local ending', () => {
  const s = mountain()
  const log = new Chapters(11, 'ABCDEF', 1)
  assert.equal(log.next(s, camp), -1)
  sites.forEach((site, i) => {
    assert.equal(log.next(s, gates[i]), i * 2)
    assert.equal(log.next(s, site.p), i * 2)
    log.remember(i * 2)
    assert.equal(log.next(s, site.p), -1)
    const before = structuredClone(s)
    s.ruins.solved[i] = true
    log.change(before, s, site.p, false)
    assert.equal(log.next(s, site.p), i * 2 + 1)
    log.remember(i * 2 + 1)
    assert.equal(log.next(s, gates[i]), -1)
    assert.equal(new Chapters(11, 'ABCDEF', 1).next(s, site.p), -1)
  })
  assert.equal(new Chapters(12, 'ABCDEF', 1).next(mountain(), gates[0]), 0)
  assert.equal(new Chapters(11, 'ZZZZZZ', 1).next(mountain(), gates[0]), 0)
  assert.equal(new Chapters(11, 'ABCDEF', 2).next(mountain(), gates[0]), 0)
})

test('remote project completion unlocks replay, local cuts queue one ending per district', () => {
  const s = mountain()
  const replay = () => [...growth(s, newBag('a'), 1).matchAll(/data-film="(\d+)"/g)].map(m => Number(m[1]))
  assert.deepEqual(replay(), [0, 2, 4, 6])
  s.projects!.done.fill(true, 4, 6)
  assert.equal(completed(s, 1), false)
  const before = structuredClone(s)
  s.projects!.done.fill(true, 0, 6)
  assert.deepEqual(replay(), [0, 1, 2, 3, 4, 6])
  const remote = new Chapters(10, 'ABCDEF', 1)
  remote.change(before, s, camp, false)
  assert.equal(remote.next(s, camp), -1)
  assert.equal(remote.next(s, gates[1]), 3)
  const local = new Chapters(11, 'ABCDEF', 1)
  local.change(before, s, camp, true)
  assert.equal(local.next(s, camp), 1)
  local.remember(1)
  assert.equal(local.next(s, camp), 3)
  local.remember(3)
  const unlocked = structuredClone(s)
  unlocked.ruins.solved[1] = true
  local.change(s, unlocked, sites[1].p, false)
  assert.equal(local.next(unlocked, sites[1].p), -1)
})

test('a displaced relic plays only its own ending on collection, never on a camp visit', () => {
  const s = mountain()
  const log = new Chapters(11, 'ABCDEF', 1)
  s.ruins.displaced.fill(true)
  assert.equal(log.next(s, salvage(2)), -1)
  const after = structuredClone(s)
  after.ruins.solved[2] = true
  log.change(s, after, salvage(2), false)
  assert.equal(log.next(after, camp), 5)
  log.remember(5)
  assert.equal(log.next(after, salvage(2)), -1)
})

test('a failed load suppresses retries for this session only', () => {
  const log = new Chapters(11, 'ABCDEF', 1)
  log.remember(0, false)
  log.remember(2)
  assert.equal(log.next(mountain(), gates[0]), -1)
  const next = new Chapters(11, 'ABCDEF', 1)
  assert.equal(next.next(mountain(), gates[0]), 0)
  assert.equal(next.next(mountain(), gates[1]), -1)
})

test('all chapter buttons have a fast-start MP4, a poster and timed Chinese captions', () => {
  const s = mountain()
  s.ruins.solved.fill(true)
  const page = growth(s, newBag('a'), 1)
  for (let i = 0; i < sites.length * 2; i++) {
    const path = 'public/chapters/' + i
    const clip = readFileSync(path + '.mp4')
    assert.ok(clip.indexOf('moov') > 0 && clip.indexOf('moov') < clip.indexOf('mdat'))
    assert.equal(readFileSync(path + '.jpg').readUInt16BE(), 0xffd8)
    const captions = readFileSync(path + '.vtt', 'utf8')
    assert.match(captions, /^WEBVTT/)
    assert.equal(captions.match(/ --> /g)?.length, 2)
    assert.ok(page.includes(`data-film="${i}"`))
    assert.ok(page.includes('播放' + sites[Math.floor(i / 2)].name + ' · ' + (i % 2 ? '功成' : '初见')))
  }
})

import type { MountainRecord } from '../shared/projects.ts'
import { api } from './api.ts'

export type Progress = {
  code: string
  name: string
  canManage: boolean
  active: boolean
  round: number
  dug: number
  total: number
  personal: number
}

export async function listProgress() {
  return (await api<{ saves: Progress[] }>('/api/saves', { action: 'list' })).saves
}

export async function renameProgress(save: Progress, name: string) {
  await api('/api/saves', { action: save.canManage ? 'rename' : 'alias', code: save.code, name })
}

export async function removeProgress(save: Progress) {
  await api('/api/saves', { action: save.canManage ? 'delete' : 'hide', code: save.code })
}

export async function nextMountain(code: string, round: number) {
  await api('/api/saves', { action: 'nextMountain', code, round })
}

export async function mountainHistory(code: string) {
  return (await api<{ records: MountainRecord[] }>('/api/saves', { action: 'history', code })).records
}

export async function photo(code: string, round: number, kind: 'before' | 'after', image?: string) {
  const result = await api<{ image?: string }>('/api/photos', {
    action: image ? 'put' : 'get', code, round, kind, image,
  })
  return result.image
}

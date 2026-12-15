import { excavation } from '../shared/excavate.ts'

export function dig(...input: Parameters<typeof excavation>) {
  const region = excavation(...input)
  if (region) for (const i of region.indices) input[0][i] = 0
  return region
}

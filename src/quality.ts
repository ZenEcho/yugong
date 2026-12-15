export const qualities = {
  low: '流畅',
  medium: '均衡',
  high: '精细',
  ultra: '电影级',
  extreme: '极致',
} as const
export type Quality = keyof typeof qualities
export const cinematic = (q: Quality) => q === 'ultra' || q === 'extreme'
export const readQuality = (value: unknown): Quality =>
  typeof value === 'string' && Object.hasOwn(qualities, value) ? value as Quality : 'high'

// Keep a pixel budget as well as a side limit. Portrait and ultrawide
// displays can exceed the renderbuffer limit even with a modest DPR.
export function renderScale(q: Quality, w: number, h: number, dpr: number, limit: number, touch = false) {
  // A phone has few CSS pixels but can have a 3x display. Bound GPU work independently of DPR.
  if (touch && (q === 'low' || q === 'medium')) {
    const pixels = q === 'low' ? 600_000 : 1_000_000
    return Math.min(dpr, q === 'low' ? 1.3 : 1.6, Math.sqrt(pixels / (w * h)), limit / Math.max(w, h))
  }
  if (q === 'extreme') {
    return Math.min(Math.max(1.6, dpr), 3, Math.min(6144, limit) / Math.max(w, h),
      Math.sqrt(14_745_600 / (w * h)))
  }
  const high = q === 'high'
  const ratio = q === 'ultra'
    ? Math.min(Math.max(1.25, dpr), 2.5, 5120 / Math.max(w, h), Math.sqrt(10_000_000 / (w * h)))
    : Math.min(dpr, q === 'low' ? 0.8 : high ? 2 : 1.15, (high ? 3840 : 2304) / w)
  return Math.min(ratio, limit / Math.max(w, h))
}

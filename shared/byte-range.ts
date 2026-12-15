// Browsers probe the MP4 header and can request a suffix or seek to an offset.
export function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value)
  if (!match || (!match[1] && !match[2])) return
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  if (start <= end) return { start, end }
}

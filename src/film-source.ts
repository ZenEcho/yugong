type Network = { downlink?: number; effectiveType?: string; saveData?: boolean; rtt?: number }

export function filmQuality(network?: Network, measuredMbps?: number) {
  if (network?.saveData || (network?.effectiveType && network.effectiveType !== '4g') ||
      (network?.rtt ?? 0) >= 450 || (network?.downlink ?? Infinity) < 3) return '/lite'
  const speed = measuredMbps ?? network?.downlink
  if (speed !== undefined && speed < 3) return '/lite'
  return speed !== undefined && speed >= 14 ? '' : '/hd'
}

export const network = () => (navigator as Navigator & { connection?: Network }).connection

export function filmSource(path: string) {
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return path + '.mp4'
  // Use actual recent asset downloads where available. Cached responses don't measure bandwidth.
  const since = performance.now() - 60_000
  const entries = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
    .filter(r => r.transferSize > 128 * 1024 && r.responseEnd > since &&
      r.responseEnd - r.responseStart > 10 && r.name.startsWith(location.origin + '/'))
    .slice(-5)
  const rates = entries.map(r => 0.008 * r.encodedBodySize / (r.responseEnd - r.responseStart)).sort((a, b) => a - b)
  return filmQuality(network(), rates[Math.floor(rates.length / 2)]) + path + '.mp4'
}

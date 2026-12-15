export type Profile = { id: number; username: string; admin: boolean }
let current: Profile | null = null
export const profile = () => current
export function identify(user: Profile | null) {
  current = user
}

export async function api<T>(url: string, body: object): Promise<T> {
  const account = current
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...(account ? { 'X-Yugong-Account': String(account.id) } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    })
  } catch {
    throw new Error('暂时无法连接游戏服务')
  }
  const data = await response.json().catch(() => null)
  if (response.status === 401 && account && current === account)
    window.dispatchEvent(new Event('yugong:expired'))
  if (!response.ok || !data) throw new Error(data?.error || '请求失败，请重试')
  return data as T
}

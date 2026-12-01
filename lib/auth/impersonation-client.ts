import type { Session } from '@supabase/supabase-js'

const STORAGE_KEY = 'impersonation-session'

function sessionId(accessToken: string) {
  try {
    const payload = accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const value: unknown = JSON.parse(atob(payload))
    return typeof value === 'object' && value !== null && 'session_id' in value && typeof value.session_id === 'string'
      ? value.session_id
      : null
  } catch {
    return null
  }
}

export function markImpersonation(userId: string, accessToken: string) {
  const id = sessionId(accessToken)
  if (!id) throw new Error('切替後のセッションを識別できません')
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, sessionId: id }))
}

export function isImpersonation(session: Session | null) {
  if (!session) return false
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    return typeof value === 'object' && value !== null && 'userId' in value && 'sessionId' in value &&
      value.userId === session.user.id && value.sessionId === sessionId(session.access_token)
  } catch {
    return false
  }
}

export function clearImpersonation() {
  localStorage.removeItem(STORAGE_KEY)
}

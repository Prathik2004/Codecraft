import type { LiveRole } from '../store/api'
import type { CodeMode } from './live-types'

/** Mirrors the server's rule: who may type in the shared editor right now. */
export function canEdit(role: LiveRole, mode: CodeMode) {
  if (role === 'OBSERVER') return false
  if (mode === 'everyone') return true
  return mode === 'student' ? role === 'STUDENT' : role === 'TEACHER'
}

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useLocation } from 'react-router-dom'
import { ApiError, getErrorMessage } from '../lib/api-error'
import { postJson } from '../lib/api-client'
import { AuthContext, type AuthUser } from './auth-context'

interface SessionResponse {
  accessToken: string
  user: AuthUser
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const [user, setUser] = useState<AuthUser | null>(null)
  const [accessToken, setAccessToken] = useState<string | null>(null)
  const [sessionPath, setSessionPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const needsSession =
    pathname === '/login' ||
    pathname === '/change-password' ||
    pathname === '/onboarding' ||
    pathname.startsWith('/teacher') ||
    pathname.startsWith('/parent')
  const loading = needsSession && !user && sessionPath !== pathname

  const applySession = useCallback((session: SessionResponse) => {
    setUser(session.user)
    setAccessToken(session.accessToken)
    setError(null)
  }, [])

  useEffect(() => {
    if (user || !needsSession) return

    let active = true
    postJson<SessionResponse>('/auth/refresh')
      .then((session) => {
        if (active) applySession(session)
      })
      .catch((cause: unknown) => {
        if (!active) return
        if (cause instanceof ApiError && cause.statusCode === 401) return
        setError(
          getErrorMessage(
            cause,
            'Unable to restore your session. Sign in again.',
          ),
        )
      })
      .finally(() => {
        if (active) setSessionPath(pathname)
      })
    return () => {
      active = false
    }
  }, [applySession, needsSession, pathname, user])

  const login = useCallback(
    async (email: string, password: string) => {
      const session = await postJson<SessionResponse>('/auth/login', {
        email,
        password,
      })
      applySession(session)
      return session.user
    },
    [applySession],
  )

  const registerTeacher = useCallback(
    async (
      name: string,
      email: string,
      password: string,
    ) => {
      const session = await postJson<SessionResponse>('/auth/teacher/register', {
        name,
        email,
        password,
      })
      applySession(session)
      return session.user
    },
    [applySession],
  )

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const session = await postJson<SessionResponse>(
        '/auth/change-password',
        { currentPassword, newPassword },
        accessToken ?? undefined,
      )
      applySession(session)
      return session.user
    },
    [accessToken, applySession],
  )

  const logout = useCallback(async () => {
    try {
      await postJson<{ success: boolean }>('/auth/logout')
    } finally {
      setUser(null)
      setAccessToken(null)
    }
  }, [])

  const value = useMemo(
    () => ({
      user,
      accessToken,
      loading,
      error,
      login,
      registerTeacher,
      changePassword,
      logout,
    }),
    [user, accessToken, loading, error, login, registerTeacher, changePassword, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

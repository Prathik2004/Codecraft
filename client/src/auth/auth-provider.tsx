import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useLocation } from 'react-router-dom'
import { getErrorMessage, isApiErrorBody } from '../lib/api-error'
import {
  useChangePasswordMutation,
  useLoginMutation,
  useLogoutMutation,
  useRefreshSessionMutation,
  useRegisterTeacherMutation,
} from '../store/api'
import { clearSession, setSession, type SessionResponse } from '../store/auth-slice'
import { useAppDispatch, useAppSelector } from '../store/store'
import { AuthContext } from './auth-context'

export function AuthProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const dispatch = useAppDispatch()
  const user = useAppSelector((state) => state.auth.user)
  const accessToken = useAppSelector((state) => state.auth.accessToken)
  const [sessionPath, setSessionPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loginRequest] = useLoginMutation()
  const [registerRequest] = useRegisterTeacherMutation()
  const [refreshRequest] = useRefreshSessionMutation()
  const [changePasswordRequest] = useChangePasswordMutation()
  const [logoutRequest] = useLogoutMutation()

  const needsSession =
    pathname === '/login' ||
    pathname === '/change-password' ||
    pathname === '/onboarding' ||
    pathname.startsWith('/teacher') ||
    pathname.startsWith('/live/') ||
    pathname.startsWith('/parent')
  const loading = needsSession && !user && sessionPath !== pathname

  const applySession = useCallback(
    (session: SessionResponse) => {
      dispatch(setSession(session))
      setError(null)
    },
    [dispatch],
  )

  // Returning visitors: the refresh cookie (kept for days, even after the browser is closed)
  // restores the session before any protected page renders.
  useEffect(() => {
    if (user || !needsSession) return

    let active = true
    refreshRequest()
      .unwrap()
      .then((session) => {
        if (active) applySession(session)
      })
      .catch((cause: unknown) => {
        if (!active) return
        if (isApiErrorBody(cause) && cause.status === 401) return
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
  }, [applySession, needsSession, pathname, refreshRequest, user])

  const login = useCallback(
    async (email: string, password: string) => {
      const session = await loginRequest({ email, password }).unwrap()
      applySession(session)
      return session.user
    },
    [applySession, loginRequest],
  )

  const registerTeacher = useCallback(
    async (name: string, email: string, password: string) => {
      const session = await registerRequest({ name, email, password }).unwrap()
      applySession(session)
      return session.user
    },
    [applySession, registerRequest],
  )

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const session = await changePasswordRequest({
        currentPassword,
        newPassword,
      }).unwrap()
      applySession(session)
      return session.user
    },
    [applySession, changePasswordRequest],
  )

  const logout = useCallback(async () => {
    try {
      await logoutRequest().unwrap()
    } finally {
      dispatch(clearSession())
    }
  }, [dispatch, logoutRequest])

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

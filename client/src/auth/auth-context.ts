import { createContext } from 'react'

export interface AuthUser {
  id: string
  name: string
  email: string
  role: 'TEACHER' | 'PARENT'
  mustChangePassword: boolean
}

export interface AuthContextValue {
  user: AuthUser | null
  accessToken: string | null
  loading: boolean
  error: string | null
  login: (email: string, password: string) => Promise<AuthUser>
  registerTeacher: (
    name: string,
    email: string,
    password: string,
  ) => Promise<AuthUser>
  changePassword: (currentPassword: string, newPassword: string) => Promise<AuthUser>
  logout: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { AuthUser } from '../auth/auth-context'

export interface SessionResponse {
  accessToken: string
  user: AuthUser
}

interface AuthState {
  accessToken: string | null
  user: AuthUser | null
}

const initialState: AuthState = { accessToken: null, user: null }

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setSession(state, action: PayloadAction<SessionResponse>) {
      state.accessToken = action.payload.accessToken
      state.user = action.payload.user
    },
    clearSession(state) {
      state.accessToken = null
      state.user = null
    },
  },
})

export const { setSession, clearSession } = authSlice.actions
export const authReducer = authSlice.reducer

import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowRight, GraduationCap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useSearchParams } from 'react-router-dom'
import { z } from 'zod'
import { useResetPasswordMutation, useValidateResetTokenMutation } from '../store/api'
import { getErrorMessage } from '../lib/api-error'

const resetSchema = z
  .object({
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .refine((value) => new TextEncoder().encode(value).length <= 72, {
        message: 'Password must be no more than 72 UTF-8 bytes',
      }),
    confirmPassword: z.string().min(1, 'Confirm your new password'),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  })

type ResetValues = z.infer<typeof resetSchema>
type LinkState = 'checking' | 'valid' | 'invalid' | 'done'

const INVALID_LINK_MESSAGE =
  'This reset link is invalid, has expired (links last 15 minutes), or was already used.'

export function ResetPasswordPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [state, setState] = useState<LinkState>(token ? 'checking' : 'invalid')
  const [requestError, setRequestError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetValues>({ resolver: zodResolver(resetSchema) })

  const [validateToken] = useValidateResetTokenMutation()
  const [resetPassword] = useResetPasswordMutation()

  // Opening the page only checks the link; the link is consumed when the password is saved.
  useEffect(() => {
    if (!token) return
    let cancelled = false
    validateToken({ token })
      .unwrap()
      .then((result) => {
        if (!cancelled) setState(result.valid ? 'valid' : 'invalid')
      })
      .catch(() => {
        if (!cancelled) setState('invalid')
      })
    return () => {
      cancelled = true
    }
  }, [token, validateToken])

  const onSubmit = async (values: ResetValues) => {
    setRequestError(null)
    try {
      await resetPassword({ token, newPassword: values.newPassword }).unwrap()
      setState('done')
    } catch (error) {
      const message = getErrorMessage(error, 'Unable to update your password. Try again.')
      if (message.includes('already used')) {
        setState('invalid')
      } else {
        setRequestError(message)
      }
    }
  }

  return (
    <main className="reference-login-page">
      <div className="reference-login-wrap">
        <section className="reference-login-content">
          <Link className="reference-brand" to="/">
            <span className="reference-brand-mark" aria-hidden="true"><GraduationCap size={18} /></span>
            <span>Codecraft Learning</span>
          </Link>
          {state === 'checking' && <p className="reference-login-subtitle" role="status">Checking your reset link…</p>}
          {state === 'invalid' && (
            <>
              <h1>Link not valid</h1>
              <p className="reference-request-error" role="alert">{INVALID_LINK_MESSAGE}</p>
              <Link className="reference-auth-switch" to="/forgot-password">Request a new reset link</Link>
            </>
          )}
          {state === 'done' && (
            <>
              <h1>Password updated</h1>
              <p className="reference-login-subtitle" role="status">
                Your password has been changed and you have been signed out everywhere.
                Sign in with your new password.
              </p>
              <Link className="reference-auth-switch" to="/login">Go to sign in</Link>
            </>
          )}
          {state === 'valid' && (
            <>
              <h1>Choose a new password</h1>
              <p className="reference-login-subtitle">This link can only be used once.</p>
              <form className="reference-auth-form" onSubmit={handleSubmit(onSubmit)} noValidate>
                <label htmlFor="reset-new-password">
                  New password
                  <input id="reset-new-password" type="password" autoComplete="new-password" {...register('newPassword')} />
                  {errors.newPassword && <span className="reference-field-error">{errors.newPassword.message}</span>}
                </label>
                <label htmlFor="reset-confirm-password">
                  Confirm new password
                  <input id="reset-confirm-password" type="password" autoComplete="new-password" {...register('confirmPassword')} />
                  {errors.confirmPassword && <span className="reference-field-error">{errors.confirmPassword.message}</span>}
                </label>
                {requestError && <p className="reference-request-error" role="alert">{requestError}</p>}
                <button type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Updating password…' : 'Update password'} <ArrowRight size={17} />
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </main>
  )
}

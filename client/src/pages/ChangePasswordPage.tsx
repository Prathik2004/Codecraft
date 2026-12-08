import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowRight, GraduationCap } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { useAuth } from '../auth/use-auth'
import { getErrorMessage } from '../lib/api-error'

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((value) => new TextEncoder().encode(value).length <= 72, {
    message: 'Password must be no more than 72 UTF-8 bytes',
  })

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your temporary password'),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, 'Confirm your new password'),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  })

type ChangePasswordValues = z.infer<typeof changePasswordSchema>

export function ChangePasswordPage() {
  const { changePassword } = useAuth()
  const navigate = useNavigate()
  const [requestError, setRequestError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
  })

  const onSubmit = async (values: ChangePasswordValues) => {
    setRequestError(null)
    try {
      const user = await changePassword(
        values.currentPassword,
        values.newPassword,
      )
      navigate(user.role === 'TEACHER' ? '/teacher' : '/parent', {
        replace: true,
      })
    } catch (error) {
      setRequestError(
        getErrorMessage(error, 'Unable to update your password. Try again.'),
      )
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
          <h1>Set a new password</h1>
          <p className="reference-login-subtitle">
            Your temporary password can only be used once. Choose a new password
            to continue.
          </p>
          <form
            className="reference-auth-form"
            onSubmit={handleSubmit(onSubmit)}
            noValidate
          >
            <label htmlFor="current-password">
              Temporary password
              <input
                id="current-password"
                type="password"
                autoComplete="current-password"
                {...register('currentPassword')}
              />
              {errors.currentPassword && (
                <span className="reference-field-error">
                  {errors.currentPassword.message}
                </span>
              )}
            </label>
            <label htmlFor="new-password">
              New password
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                {...register('newPassword')}
              />
              {errors.newPassword && (
                <span className="reference-field-error">
                  {errors.newPassword.message}
                </span>
              )}
            </label>
            <label htmlFor="confirm-password">
              Confirm new password
              <input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                {...register('confirmPassword')}
              />
              {errors.confirmPassword && (
                <span className="reference-field-error">
                  {errors.confirmPassword.message}
                </span>
              )}
            </label>
            {requestError && (
              <p className="reference-request-error" role="alert">
                {requestError}
              </p>
            )}
            <button type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Updating password…' : 'Set new password'}{' '}
              <ArrowRight size={17} />
            </button>
          </form>
        </section>
      </div>
    </main>
  )
}

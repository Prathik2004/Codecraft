import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowRight, GraduationCap } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { z } from 'zod'
import { useForgotPasswordMutation } from '../store/api'
import { getErrorMessage } from '../lib/api-error'

const forgotSchema = z.object({
  email: z.email('Enter a valid email address'),
})

type ForgotValues = z.infer<typeof forgotSchema>

export function ForgotPasswordPage() {
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [requestError, setRequestError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotValues>({ resolver: zodResolver(forgotSchema) })

  const [forgotPassword] = useForgotPasswordMutation()

  const onSubmit = async (values: ForgotValues) => {
    setRequestError(null)
    try {
      await forgotPassword({ email: values.email }).unwrap()
      setSentTo(values.email)
    } catch (error) {
      setRequestError(getErrorMessage(error, 'Unable to send the reset link. Try again.'))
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
          <h1>Forgot your password?</h1>
          {sentTo ? (
            <>
              <p className="reference-login-subtitle" role="status">
                If an account exists for <strong>{sentTo}</strong>, we have sent a reset link
                to that address. The link works once and expires in 15 minutes.
              </p>
              <p className="reference-account-note">
                Nothing arrived? Check your spam folder, or request a new link (the newest one
                is the only one that works).
              </p>
              <button className="reference-auth-switch" type="button" onClick={() => setSentTo(null)}>
                Use a different email
              </button>
            </>
          ) : (
            <>
              <p className="reference-login-subtitle">
                Enter the email on your account and we will send you a link to choose a new password.
              </p>
              <form className="reference-auth-form" onSubmit={handleSubmit(onSubmit)} noValidate>
                <label htmlFor="forgot-email">
                  Email
                  <input id="forgot-email" type="email" autoComplete="email" placeholder="you@example.com" {...register('email')} />
                  {errors.email && <span className="reference-field-error">{errors.email.message}</span>}
                </label>
                {requestError && <p className="reference-request-error" role="alert">{requestError}</p>}
                <button type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Sending link…' : 'Send reset link'} <ArrowRight size={17} />
                </button>
              </form>
            </>
          )}
          <Link className="reference-home-link" to="/login">Back to sign in</Link>
        </section>
      </div>
    </main>
  )
}

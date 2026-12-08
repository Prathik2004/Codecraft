import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowRight, GraduationCap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { useAuth } from '../auth/use-auth'
import { LearningSceneLoader } from '../components/LearningSceneLoader'
import { getErrorMessage } from '../lib/api-error'

const loginSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .refine((value) => new TextEncoder().encode(value).length <= 72, {
      message: 'Password must be no more than 72 UTF-8 bytes',
    }),
})

const teacherSignupSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(100),
  email: z.email('Enter a valid email address'),
  password: loginSchema.shape.password,
  confirmPassword: z.string().min(1, 'Confirm your password'),
}).refine((values) => values.password === values.confirmPassword, {
  path: ['confirmPassword'],
  message: 'Passwords do not match',
})

type LoginValues = z.infer<typeof loginSchema>
type TeacherSignupValues = z.infer<typeof teacherSignupSchema>

export function LoginPage() {
  const { login, registerTeacher, error: sessionError } = useAuth()
  const navigate = useNavigate()
  const [isTeacherSignup, setIsTeacherSignup] = useState(false)
  const [showScene, setShowScene] = useState(() => window.matchMedia('(min-width: 1000px)').matches)
  const [requestError, setRequestError] = useState<string | null>(null)
  const loginForm = useForm<LoginValues>({ resolver: zodResolver(loginSchema) })
  const signupForm = useForm<TeacherSignupValues>({ resolver: zodResolver(teacherSignupSchema) })
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = loginForm

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1000px)')
    const updateSceneVisibility = () => setShowScene(media.matches)
    media.addEventListener('change', updateSceneVisibility)
    return () => media.removeEventListener('change', updateSceneVisibility)
  }, [])

  const onSubmit = async (values: LoginValues) => {
    setRequestError(null)
    try {
      const user = await login(values.email, values.password)
      navigate(
        user.mustChangePassword
          ? '/change-password'
          : user.role === 'TEACHER'
            ? '/teacher'
            : '/parent',
        { replace: true },
      )
    } catch (error) {
      setRequestError(getErrorMessage(error, 'Unable to sign in. Try again.'))
    }
  }

  const onTeacherSignup = async (values: TeacherSignupValues) => {
    setRequestError(null)
    try {
      const user = await registerTeacher(
        values.name,
        values.email,
        values.password,
      )
      navigate(user.role === 'TEACHER' ? '/onboarding' : '/parent', { replace: true })
    } catch (error) {
      setRequestError(
        getErrorMessage(error, 'Unable to create your account. Try again.'),
      )
    }
  }

  const toggleTeacherSignup = () => {
    setRequestError(null)
    setIsTeacherSignup((current) => !current)
  }

  return (
    <main className="reference-login-page">
      <div className="reference-login-wrap">
        <section className="reference-login-content">
          <Link className="reference-brand" to="/">
            <span className="reference-brand-mark" aria-hidden="true"><GraduationCap size={18} /></span>
            <span>Codecraft Learning</span>
          </Link>
          <h1>{isTeacherSignup ? 'Create your teacher account' : 'Welcome back'}</h1>
          <p className="reference-login-subtitle">
            {isTeacherSignup
              ? 'Set up your teaching space and start connecting with families.'
              : 'Sign in to continue to your learning space.'}
          </p>
          {isTeacherSignup ? (
            <form className="reference-auth-form" onSubmit={signupForm.handleSubmit(onTeacherSignup)} noValidate>
              <label htmlFor="teacher-name">
                Name
                <input id="teacher-name" autoComplete="name" placeholder="Your name" {...signupForm.register('name')} />
                {signupForm.formState.errors.name && <span className="reference-field-error">{signupForm.formState.errors.name.message}</span>}
              </label>
              <label htmlFor="teacher-email">
                Email
                <input id="teacher-email" type="email" autoComplete="email" placeholder="you@example.com" {...signupForm.register('email')} />
                {signupForm.formState.errors.email && <span className="reference-field-error">{signupForm.formState.errors.email.message}</span>}
              </label>
              <label htmlFor="teacher-password">
                Password
                <input id="teacher-password" type="password" autoComplete="new-password" placeholder="At least 8 characters" {...signupForm.register('password')} />
                {signupForm.formState.errors.password && <span className="reference-field-error">{signupForm.formState.errors.password.message}</span>}
              </label>
              <label htmlFor="teacher-confirm-password">
                Confirm password
                <input id="teacher-confirm-password" type="password" autoComplete="new-password" placeholder="Enter your password again" {...signupForm.register('confirmPassword')} />
                {signupForm.formState.errors.confirmPassword && <span className="reference-field-error">{signupForm.formState.errors.confirmPassword.message}</span>}
              </label>
              {requestError && <p className="reference-request-error" role="alert">{requestError}</p>}
              <button type="submit" disabled={signupForm.formState.isSubmitting}>
                {signupForm.formState.isSubmitting ? 'Creating account…' : 'Create teacher account'} <ArrowRight size={17} />
              </button>
            </form>
          ) : (
            <form className="reference-auth-form" onSubmit={handleSubmit(onSubmit)} noValidate>
              <label htmlFor="email">
                Email
                <input id="email" type="email" autoComplete="email" placeholder="you@example.com" {...register('email')} />
                {errors.email && <span className="reference-field-error">{errors.email.message}</span>}
              </label>
              <label htmlFor="password">
                Password
                <input id="password" type="password" autoComplete="current-password" placeholder="Enter your password" {...register('password')} />
                {errors.password && <span className="reference-field-error">{errors.password.message}</span>}
              </label>
              <Link className="reference-forgot-link" to="/forgot-password">Forgot password?</Link>
              {(requestError || sessionError) && (
                <p className="reference-request-error" role="alert">{requestError || sessionError}</p>
              )}
              <button type="submit" disabled={loginForm.formState.isSubmitting}>
                {loginForm.formState.isSubmitting ? 'Signing in…' : 'Sign in'} <ArrowRight size={17} />
              </button>
            </form>
          )}
          <p className="reference-account-note">
            Parent accounts are set up by a teacher. Teachers can create an account here.
          </p>
          <button className="reference-auth-switch" type="button" onClick={toggleTeacherSignup}>
            {isTeacherSignup ? 'Already have a teacher account? Sign in' : 'New teacher? Create an account'}
          </button>
          <Link className="reference-home-link" to="/">Back to Codecraft Learning</Link>
        </section>
        <div className="reference-login-art">
          {showScene && <LearningSceneLoader variant="login" />}
          <span className="reference-art-caption">MAKE ROOM FOR A BRIGHT IDEA</span>
        </div>
      </div>
    </main>
  )
}

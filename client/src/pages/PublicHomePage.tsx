import {
  ArrowRight,
  ArrowUpRight,
  BookOpenCheck,
  CalendarCheck,
  CalendarDays,
  Check,
  ClipboardList,
  GraduationCap,
  LayoutDashboard,
  Menu,
  Play,
  Sparkles,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { z } from 'zod'
import { GlassCard, Reveal } from '../components/landing/Glass'
import { HeroSceneLoader } from '../components/landing/HeroSceneLoader'
import { ScrollBookStory } from '../components/landing/ScrollBookStory'
import { useCreateEnquiryMutation } from '../store/api'
import { getErrorMessage } from '../lib/api-error'
import '../Landing.css'

gsap.registerPlugin(ScrollTrigger)

const courses = [
  { number: '01', title: 'Student records', detail: 'One tidy profile for every student: contact details, parents, subjects, notes and history, always at hand.', tag: 'EVERY STUDENT', icon: Users, tone: 'violet' },
  { number: '02', title: 'Classes & schedule', detail: 'Plan your weekly timetable, run sessions, and share materials and homework with the right students.', tag: 'EVERY CLASS', icon: CalendarDays, tone: 'cyan' },
  { number: '03', title: 'Attendance', detail: 'Mark who came in a couple of taps and see each student’s attendance at a glance.', tag: 'EVERY DAY', icon: CalendarCheck, tone: 'pink' },
  { number: '04', title: 'Quizzes & assignments', detail: 'Set quizzes and assignments, record marks, and keep a clear trail of how each student is progressing.', tag: 'EVERY SCORE', icon: ClipboardList, tone: 'violet' },
  { number: '05', title: 'Fees & payments', detail: 'Track fees, record payments and see what is paid or pending, with invoices students’ families can view.', tag: 'EVERY PAYMENT', icon: Wallet, tone: 'cyan' },
  { number: '06', title: 'Parent portal', detail: 'Families sign in to follow classes, attendance, quiz results and fees, so you answer fewer messages.', tag: 'EVERY FAMILY', icon: LayoutDashboard, tone: 'pink' },
]

const principles = [
  { icon: Users, tone: 'amber', kicker: 'BUILT FOR MANY TEACHERS', title: 'Your own space.', text: 'Every teacher signs in to a private workspace with their own students, classes and records. Nothing is shared unless you want it to be.' },
  { icon: BookOpenCheck, tone: 'cyan', kicker: 'RETIRE THE NOTEBOOK', title: 'Records you can find.', text: 'No more registers, spreadsheets and chat scrolling. Attendance, marks and fees live together and stay searchable.' },
  { icon: Wallet, tone: 'pink', kicker: 'GET PAID WITH CLARITY', title: 'Know who has paid.', text: 'See fees due, payments received and pending balances per student without doing any sums.' },
]

const steps = [
  { number: '01', icon: GraduationCap, title: 'Create your teacher account', text: 'Tell us about your classes. Your workspace is private to you.' },
  { number: '02', icon: UserPlus, title: 'Add your students and classes', text: 'Set up students, parents and your weekly schedule in minutes.' },
  { number: '03', icon: CalendarCheck, title: 'Teach, track and get paid', text: 'Mark attendance, record quiz scores and log payments as you go. Everything stays up to date.' },
]

const portalFeatures = ['Upcoming classes', 'Attendance record', 'Quiz & assignment results', 'Fees & payment status']

const faqs = [
  { question: 'Who is this for?', answer: 'Independent teachers and tutors who run classes for their own students (music, maths, coding, languages, anything) but do not have a system for records, attendance and payments.' },
  { question: 'Can several teachers use it, each with their own students?', answer: 'Yes. Every teacher has a separate login and workspace. You only see your own students, classes and records.' },
  { question: 'Can parents see what is happening?', answer: 'Yes. Each family gets a private account to see upcoming classes, attendance, quiz results, assignments and fee status.' },
  { question: 'How do I get started?', answer: 'Send us a short note below. We will set up your teacher account and help you add your first students.' },
]

const stats = [
  { value: 'Many', label: 'Teachers, one platform' },
  { value: 'Own', label: 'Students per teacher' },
  { value: 'All', label: 'Records in one place' },
  { value: '₹', label: 'Fees & payments tracked' },
]

const enquirySchema = z.object({
  name: z.string().trim().min(2, 'Please enter your name').max(120),
  email: z.email('Enter a valid email address'),
  learnerAgeRange: z.string().max(40).optional(),
  message: z.string().trim().min(20, 'Please share a little more detail').max(2000),
})

type EnquiryValues = z.infer<typeof enquirySchema>

export function PublicHomePage() {
  const root = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const [menuOpen, setMenuOpen] = useState(false)
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const [enquiryResult, setEnquiryResult] = useState<string | null>(null)
  const [enquiryError, setEnquiryError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<EnquiryValues>({ resolver: zodResolver(enquirySchema) })

  // Hero entrance timeline and scroll-driven drift of the background glows.
  useEffect(() => {
    if (reduced || !root.current) return
    const context = gsap.context(() => {
      gsap.from('[data-intro]', {
        y: 36,
        opacity: 0,
        duration: 1,
        ease: 'power3.out',
        stagger: 0.11,
        clearProps: 'all',
      })
      gsap.utils.toArray<HTMLElement>('[data-drift]').forEach((glow) => {
        gsap.to(glow, {
          y: Number(glow.dataset.drift) * 140,
          ease: 'none',
          scrollTrigger: { trigger: document.body, start: 'top top', end: 'bottom bottom', scrub: 0.8 },
        })
      })
    }, root)
    return () => context.revert()
  }, [reduced])

  const [createEnquiry] = useCreateEnquiryMutation()

  const submitEnquiry = async (values: EnquiryValues) => {
    setEnquiryResult(null)
    setEnquiryError(null)
    try {
      const result = await createEnquiry(values).unwrap()
      setEnquiryResult(result.message)
      reset()
    } catch (error) {
      setEnquiryError(
        getErrorMessage(error, "We couldn't send your enquiry. Try again."),
      )
    }
  }

  return (
    <div className="lp" ref={root}>
      <a className="lp-skip" href="#main">Skip to main content</a>
      <div className="lp-bg" aria-hidden="true">
        <span className="lp-glow lp-glow-violet" data-drift="1"><i /></span>
        <span className="lp-glow lp-glow-cyan" data-drift="-0.6"><i /></span>
        <span className="lp-glow lp-glow-pink" data-drift="0.8"><i /></span>
        <span className="lp-grid" />
      </div>

      <header className="lp-header">
        <div className="lp-nav-pill">
          <Link className="lp-brand" to="/" aria-label="Codecraft Learning home">
            <span className="lp-brand-mark"><GraduationCap size={18} /></span>
            <span>Codecraft<span className="lp-brand-muted"> Learning</span></span>
          </Link>
          <nav className={`lp-nav ${menuOpen ? 'lp-nav-open' : ''}`} aria-label="Main navigation">
            <a href="#approach" onClick={() => setMenuOpen(false)}>Why Codecraft</a>
            <a href="#courses" onClick={() => setMenuOpen(false)}>Features</a>
            <a href="#how" onClick={() => setMenuOpen(false)}>How it works</a>
            <a href="#faq" onClick={() => setMenuOpen(false)}>FAQs</a>
            <Link to="/login" className="lp-nav-login">Sign in</Link>
            <a href="#contact" className="lp-nav-cta" onClick={() => setMenuOpen(false)}>Get started <ArrowUpRight size={15} /></a>
          </nav>
          <button type="button" className="lp-menu-toggle" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </header>

      <main id="main">
        <section className="lp-hero">
          <div className="lp-hero-copy">
            <span className="lp-eyebrow" data-intro><span className="lp-pulse" /> FOR TEACHERS WHO RUN THEIR OWN CLASSES</span>
            <h1 data-intro>Teach.<br /><span className="lp-gradient-text">We’ll keep the records.</span></h1>
            <p className="lp-lede" data-intro>One simple place for tutors to manage students, classes, attendance, quizzes and payments. Every teacher gets their own login and their own students.</p>
            <div className="lp-actions" data-intro>
              <a className="lp-btn lp-btn-primary" href="#contact">Get your teacher account <ArrowRight size={17} /></a>
              <a className="lp-btn lp-btn-glass" href="#how">See how it works</a>
            </div>
            <ul className="lp-stats" data-intro>
              {stats.map((stat) => (
                <li key={stat.label}><strong>{stat.value}</strong><span>{stat.label}</span></li>
              ))}
            </ul>
          </div>

          <div className="lp-hero-visual" data-intro>
            <HeroSceneLoader />
            <GlassCard className="lp-code-window">
              <div className="lp-code-bar"><i /><i /><i /><span>Maths · Grade 8 · Today</span><span className="lp-run"><Play size={11} /> Live</span></div>
              <ul className="lp-ledger" aria-label="Example class record">
                <li><span>Aarav S.</span><b className="lp-ok">Present</b><em>Quiz 18/20</em></li>
                <li><span>Meera K.</span><b className="lp-ok">Present</b><em>Fees paid</em></li>
                <li><span>Rohan P.</span><b className="lp-warn">Absent</b><em>Fees due</em></li>
              </ul>
            </GlassCard>
            <GlassCard className="lp-chip lp-chip-a"><Wallet size={15} /> Payment received</GlassCard>
            <GlassCard className="lp-chip lp-chip-b"><Check size={15} /> Attendance saved</GlassCard>
            <span className="lp-tag lp-tag-html">Quizzes</span>
            <span className="lp-tag lp-tag-js">Fees</span>
            <span className="lp-tag lp-tag-py">Attendance</span>
          </div>
        </section>

        <ScrollBookStory />

        <section className="lp-section" id="approach">
          <Reveal className="lp-section-head">
            <span className="lp-eyebrow">WHY TEACHERS CHOOSE CODECRAFT</span>
            <h2>Less admin.<br /><span className="lp-gradient-text">More teaching.</span></h2>
            <p className="lp-large">You teach well, but the registers, payment reminders and mark sheets eat your evenings. Codecraft gives every independent teacher a proper system without needing a school or a website of their own.</p>
          </Reveal>
          <div className="lp-grid-3">
            {principles.map(({ icon: Icon, tone, kicker, title, text }, index) => (
              <Reveal key={title} delay={index * 0.1}>
                <GlassCard className="lp-card lp-hover-lift">
                  <span className={`lp-icon lp-tone-${tone}`}><Icon size={22} /></span>
                  <span className="lp-eyebrow">{kicker}</span>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </GlassCard>
              </Reveal>
            ))}
          </div>
        </section>

        <section className="lp-section" id="courses">
          <Reveal className="lp-section-head lp-split">
            <div>
              <span className="lp-eyebrow">EVERYTHING A TEACHER TRACKS</span>
              <h2>One platform for<br /><span className="lp-gradient-text">the whole class.</span></h2>
            </div>
            <p className="lp-large">From the first enrolment to the last payment, everything you need to run your classes is in one place.</p>
          </Reveal>
          <div className="lp-grid-3">
            {courses.map(({ number, title, detail, tag, icon: Icon, tone }, index) => (
              <Reveal key={title} delay={index * 0.1}>
                <GlassCard as="article" className={`lp-card lp-course lp-hover-lift lp-tone-${tone}`}>
                  <div className="lp-course-top"><span>{number} / TOOLKIT</span><span className="lp-tag-pill">{tag}</span></div>
                  <div className="lp-course-art" aria-hidden="true"><span className="lp-course-orb" /><span className="lp-course-icon"><Icon size={34} strokeWidth={1.4} /></span></div>
                  <h3>{title}</h3>
                  <p>{detail}</p>
                  <a className="lp-link" href="#contact">Get started <ArrowUpRight size={15} /></a>
                </GlassCard>
              </Reveal>
            ))}
          </div>
          <p className="lp-note"><Sparkles size={15} /> Not sure it fits your classes? Tell us how you teach and we’ll help you set up.</p>
        </section>

        <section className="lp-section" id="how">
          <Reveal className="lp-section-head">
            <span className="lp-eyebrow">HOW IT WORKS</span>
            <h2>Set up in minutes.<br /><span className="lp-gradient-text">Run it every day.</span></h2>
          </Reveal>
          <ol className="lp-steps">
            {steps.map(({ number, icon: Icon, title, text }, index) => (
              <li key={number}>
                <Reveal delay={index * 0.1}>
                  <GlassCard className="lp-card lp-step">
                    <span className="lp-step-top"><span className="lp-step-number">{number}</span><span className="lp-icon lp-tone-cyan"><Icon size={22} /></span></span>
                    <h3>{title}</h3>
                    <p>{text}</p>
                  </GlassCard>
                </Reveal>
              </li>
            ))}
          </ol>
          <Reveal delay={0.1}>
            <GlassCard className="lp-portal">
              <div className="lp-portal-copy">
                <span className="lp-icon lp-tone-amber"><LayoutDashboard size={22} /></span>
                <div>
                  <h3>A private portal for families</h3>
                  <p>Parents and students get their own account to follow along, so you spend less time answering messages.</p>
                </div>
              </div>
              <ul className="lp-portal-list">
                {portalFeatures.map((feature) => (
                  <li key={feature}><span><Check size={13} /></span>{feature}</li>
                ))}
              </ul>
              <Link className="lp-link" to="/login">Sign in <ArrowUpRight size={15} /></Link>
            </GlassCard>
          </Reveal>
        </section>

        <section className="lp-section lp-story" id="stories">
          <Reveal>
            <GlassCard className="lp-story-card">
              <span className="lp-eyebrow">FROM THE STAFFROOM</span>
              <p className="lp-story-quote">“I finally know<br />who has paid.”</p>
              <span className="lp-story-sign">— every teacher, eventually</span>
              <span className="lp-story-check"><Check size={18} /></span>
            </GlassCard>
          </Reveal>
          <Reveal delay={0.12} className="lp-story-copy">
            <span className="lp-eyebrow">BUILT AROUND HOW TUTORS WORK</span>
            <h2>Your classes,<br /><span className="lp-gradient-text">in good order.</span></h2>
            <p className="lp-large">A register you can trust, marks you can show a parent, and payments you do not have to chase. Spend your energy on the students, not the paperwork.</p>
            <ul className="lp-checks">
              <li><span><Check size={14} /></span> Attendance and quiz records for every student</li>
              <li><span><Check size={14} /></span> Fees and payments tracked without spreadsheets</li>
              <li><span><Check size={14} /></span> Your own private students and classes</li>
            </ul>
            <a className="lp-link" href="#contact">Get your teacher account <ArrowRight size={16} /></a>
          </Reveal>
        </section>

        <section className="lp-section lp-quote-wrap">
          <Reveal>
            <GlassCard as="figure" className="lp-quote">
              <blockquote>Good teaching deserves good records. Keep your classes organised and keep your time for <em>teaching</em>.</blockquote>
              <figcaption><span /> THE CODECRAFT PROMISE</figcaption>
            </GlassCard>
          </Reveal>
        </section>

        <section className="lp-section lp-faq" id="faq">
          <Reveal className="lp-faq-head">
            <span className="lp-eyebrow">QUESTIONS TEACHERS ASK</span>
            <h2>Before you<br /><span className="lp-gradient-text">sign up.</span></h2>
            <p className="lp-large">Wondering if Codecraft fits the way you teach? Here are the common questions.</p>
            <a className="lp-link" href="#contact">Ask us anything <ArrowRight size={15} /></a>
          </Reveal>
          <Reveal delay={0.1} className="lp-faq-list">
            {faqs.map((faq, index) => {
              const open = openFaq === index
              return (
                <GlassCard as="article" className={`lp-faq-item ${open ? 'lp-faq-open' : ''}`} key={faq.question}>
                  <button type="button" aria-expanded={open} onClick={() => setOpenFaq(open ? null : index)}>
                    <span><small>0{index + 1}</small>{faq.question}</span>
                    <span className="lp-faq-toggle" aria-hidden="true">{open ? '−' : '+'}</span>
                  </button>
                  <AnimatePresence initial={false}>
                    {open && (
                      <motion.div
                        key="answer"
                        initial={reduced ? false : { height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                        style={{ overflow: 'hidden' }}
                      >
                        <p>{faq.answer}</p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </GlassCard>
              )
            })}
          </Reveal>
        </section>

        <section className="lp-section lp-contact" id="contact">
          <Reveal className="lp-contact-copy">
            <span className="lp-eyebrow">GET YOUR TEACHER ACCOUNT</span>
            <h2>Tell us about<br /><span className="lp-gradient-text">your classes.</span></h2>
            <p className="lp-large">Share what you teach and roughly how many students you have. We will set up your workspace and get you started.</p>
            <div className="lp-assure"><span><Check size={14} /></span> No commitment. Just a friendly first step.</div>
          </Reveal>
          <Reveal delay={0.1}>
            <GlassCard className="lp-form">
              <form onSubmit={handleSubmit(submitEnquiry)} noValidate>
                <div className="lp-field-row">
                  <div className="lp-field">
                    <label htmlFor="enquiry-name">Your name</label>
                    <input id="enquiry-name" autoComplete="name" placeholder="How should we address you?" {...register('name')} />
                    {errors.name && <span className="lp-field-error">{errors.name.message}</span>}
                  </div>
                  <div className="lp-field">
                    <label htmlFor="enquiry-email">Email address</label>
                    <input id="enquiry-email" type="email" autoComplete="email" placeholder="you@example.com" {...register('email')} />
                    {errors.email && <span className="lp-field-error">{errors.email.message}</span>}
                  </div>
                </div>
                <div className="lp-field">
                  <label htmlFor="enquiry-age">Number of students <span>OPTIONAL</span></label>
                  <select id="enquiry-age" defaultValue="" {...register('learnerAgeRange')}>
                    <option value="">Choose a range</option>
                    <option value="1–10 students">1–10</option>
                    <option value="11–30 students">11–30</option>
                    <option value="31–60 students">31–60</option>
                    <option value="60+ students">60+</option>
                  </select>
                </div>
                <div className="lp-field">
                  <label htmlFor="enquiry-message">What do you teach, and what do you need help with?</label>
                  <textarea id="enquiry-message" rows={4} placeholder="For example: I teach maths to Grade 6–10 and track everything on paper…" {...register('message')} />
                  {errors.message && <span className="lp-field-error">{errors.message.message}</span>}
                </div>
                {(enquiryError || enquiryResult) && (
                  <p className={enquiryError ? 'lp-form-error' : 'lp-form-success'} role="status">
                    {enquiryError || enquiryResult}
                  </p>
                )}
                <button type="submit" className="lp-btn lp-btn-primary lp-submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Sending…' : 'Request my account'} <ArrowRight size={16} />
                </button>
                <p className="lp-privacy">Your details are only used to respond to this enquiry.</p>
              </form>
            </GlassCard>
          </Reveal>
        </section>

        <section className="lp-section lp-closing">
          <Reveal>
            <GlassCard className="lp-closing-card">
              <span className="lp-eyebrow">READY WHEN YOU ARE</span>
              <h2>Give your classes<br />the <span className="lp-gradient-text">system they deserve.</span></h2>
              <p className="lp-large">Set up your students, classes and fees in an afternoon.</p>
              <a className="lp-btn lp-btn-primary" href="#contact">Get your teacher account <ArrowRight size={16} /></a>
            </GlassCard>
          </Reveal>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-footer-main">
          <div className="lp-footer-brand">
            <Link className="lp-brand" to="/"><span className="lp-brand-mark"><GraduationCap size={18} /></span><span>Codecraft<span className="lp-brand-muted"> Learning</span></span></Link>
            <p>Class records, attendance and fees<br />for independent teachers.</p>
          </div>
          <div className="lp-footer-col"><span className="lp-eyebrow">EXPLORE</span><a href="#approach">Why Codecraft</a><a href="#courses">Features</a><a href="#how">How it works</a><a href="#faq">FAQs</a></div>
          <div className="lp-footer-col"><span className="lp-eyebrow">SAY HELLO</span><a href="#contact">Get in touch <ArrowUpRight size={13} /></a><Link to="/login">Sign in <ArrowUpRight size={13} /></Link></div>
        </div>
        <div className="lp-footer-bottom"><span>© 2026 Codecraft Learning. Built for teachers.</span><span>Made for teachers, one class at a time <span className="lp-heart">♥</span></span></div>
      </footer>
    </div>
  )
}

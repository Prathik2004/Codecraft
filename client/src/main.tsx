import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod'
import './index.css'
import './App.css'
import './ReferenceDesign.css'
import App from './App.tsx'

// Zod otherwise probes for eval() support, which the site's Content-Security-Policy blocks.
z.config({ jitless: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

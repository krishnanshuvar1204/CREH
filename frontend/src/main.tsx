import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary'
import { initErrorTracking, setTrackedUser } from './lib/errorTracking'
import { useAuthStore } from './stores/authStore'

void initErrorTracking().then(() => {
  setTrackedUser(useAuthStore.getState().user?.id ?? null)
  useAuthStore.subscribe((s) => setTrackedUser(s.user?.id ?? null))
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import { startTranslation } from './i18n'

// Eerst het woordenboek laden (FR/EN), zodat de pagina meteen vertaald verschijnt.
startTranslation()
  .catch((e) => console.error('vertaling', e))
  .finally(() => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </StrictMode>,
    )
  })

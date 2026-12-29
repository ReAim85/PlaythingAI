// import { Provider } from "@/components/ui/provider"
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ChakraProvider, extendTheme } from '@chakra-ui/react'
import { AuthProvider } from './lib/auth'
import App from './App.jsx'

// The landing page's fonts everywhere, including toasts (loaded in index.html).
const theme = extendTheme({
  // chakra v2 has no amber palette and no gray.950; the practice screens use both.
  colors: {
    amber: {
      50: '#fffbeb', 100: '#fef3c7', 200: '#fde68a', 300: '#fcd34d', 400: '#fbbf24',
      500: '#f59e0b', 600: '#d97706', 700: '#b45309', 800: '#92400e', 900: '#78350f',
    },
    gray: { 950: '#030712' },
  },
  fonts: {
    heading: "'DM Serif Display', serif",
    body: "'DM Sans', sans-serif",
  },
})

createRoot(document.getElementById('root')).render(
    <ChakraProvider theme={theme}>
    <BrowserRouter>
    <AuthProvider>
    <App />
    </AuthProvider>
    </BrowserRouter>
    </ChakraProvider>,
)

// import { Provider } from "@/components/ui/provider"
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ChakraProvider, extendTheme } from '@chakra-ui/react'
import { AuthProvider } from './lib/auth'
import App from './App.jsx'

// The landing page's fonts everywhere, including toasts (loaded in index.html).
const theme = extendTheme({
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

import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react-swc'

// Tests run offline in jsdom with fetch mocked (src/test/utils.jsx).
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true, // lets Testing Library clean up the DOM after every test
    setupFiles: ['./src/test/setup.js'],
    maxWorkers: 2, // jsdom is memory hungry
  },
})

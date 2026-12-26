import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

export default {
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': '/app/src' }, dedupe: ['react', 'react-dom'] },
}

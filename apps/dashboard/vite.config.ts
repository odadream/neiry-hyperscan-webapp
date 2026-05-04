import path from "path"
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    target: 'esnext',
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-ui': ['@radix-ui/react-slot', 'class-variance-authority', 'clsx', 'tailwind-merge'],
          'vendor-icons': ['lucide-react'],
          'vendor-cytoscape': ['cytoscape', 'react-cytoscapejs'],
        },
      },
    },
    chunkSizeWarningLimit: 500,
    sourcemap: false,
  },
  esbuild: {
    treeShaking: true,
    legalComments: 'none',
    drop: ['console', 'debugger'],
  },
})

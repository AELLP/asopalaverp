import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

function localR2PresignDevPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'asopalav-r2-presign-dev',
    configureServer(server) {
      server.middlewares.use('/api/r2-presign', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          const rawBody = Buffer.concat(chunks).toString('utf8');
          const payload = rawBody ? JSON.parse(rawBody) : {};
          const { processR2Presign } = await import('./api/r2-presign');
          const result = await processR2Presign(payload, { ...process.env, ...env });
          res.statusCode = result.status;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result.json));
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err?.message || 'Dev presign error' }));
        }
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), localR2PresignDevPlugin(env)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        'ui': path.resolve(__dirname, './src/components/ui'),
      },
    },
    server: {
      port: 3001,
      host: true,
      watch: {
        usePolling: true,
        interval: 100,
      },
    },
    build: {
      target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
      minify: 'esbuild',
      cssCodeSplit: true,
      chunkSizeWarningLimit: 650,
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom', 'zustand'],
            'vendor-supabase': ['@supabase/supabase-js'],
            'vendor-icons': ['lucide-react'],
            'vendor-utils': ['date-fns', 'clsx', 'tailwind-merge', 'bcryptjs'],
          },
        },
      },
    },
  };
});

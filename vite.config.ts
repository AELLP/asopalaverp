import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

function localApiDevPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'asopalav-local-api-dev',
    configureServer(server) {
      const attachJsonRoute = (
        route: string,
        importer: () => Promise<{ handler: (body: any, envMap: Record<string, string | undefined>) => Promise<{ status: number; json: any }> }>,
        options?: { requireAuth?: boolean }
      ) => {
        server.middlewares.use(route, async (req, res, next) => {
          if (req.method !== 'POST') return next();
          try {
            const fullEnv = { ...process.env, ...env };
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(Buffer.from(chunk));
            const rawBody = Buffer.concat(chunks).toString('utf8');
            const payload = rawBody ? JSON.parse(rawBody) : {};
            if (options?.requireAuth) {
              const { resolveAuthenticatedCaller, DELETE_ALLOWED_ROLES } = await import('./api/r2-presign');
              const caller = await resolveAuthenticatedCaller(req, fullEnv);
              if (!caller) {
                res.statusCode = 401;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ error: 'Unauthorized: Valid signed-in session required.' }));
                return;
              }
              if (payload?.action === 'delete' && !DELETE_ALLOWED_ROLES.has(caller.role_code)) {
                res.statusCode = 403;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ error: 'Forbidden: Only Admin or Store Manager can delete stored media.' }));
                return;
              }
            }
            const { handler } = await importer();
            const result = await handler(payload, fullEnv);
            if (route === '/api/auth-login' && result.status === 200 && result.json?.success && result.json?.token) {
              res.setHeader(
                'Set-Cookie',
                `asopalav_session=${encodeURIComponent(result.json.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200`
              );
            }
            res.statusCode = result.status;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(result.json));
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err?.message || 'Local API error' }));
          }
        });
      };

      attachJsonRoute(
        '/api/r2-presign',
        async () => {
          const mod = await import('./api/r2-presign');
          return { handler: mod.processR2Presign };
        },
        { requireAuth: true }
      );
      attachJsonRoute('/api/auth-login', async () => {
        const mod = await import('./api/auth-login');
        return { handler: mod.processAuthLogin };
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), localApiDevPlugin(env)],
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

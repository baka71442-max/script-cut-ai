import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Serves and bundles single-threaded @ffmpeg/core ESM JS & WASM locally under /ffmpeg-core/
      // so in-browser MP4 export works reliably offline and inside iframes without CDN issues.
      {
        name: 'local-ffmpeg-core-assets',
        configureServer(server) {
          const coreDir = path.resolve(__dirname, 'node_modules/@ffmpeg/core/dist/esm');
          server.middlewares.use('/ffmpeg-core', (req, res, next) => {
            const rawUrl = (req.url || '/').split('?')[0];
            const fileName = path.basename(rawUrl);
            if (fileName !== 'ffmpeg-core.js' && fileName !== 'ffmpeg-core.wasm') {
              return next();
            }
            const filePath = path.join(coreDir, fileName);
            if (!fs.existsSync(filePath)) {
              return next();
            }
            res.setHeader(
              'Content-Type',
              fileName.endsWith('.wasm') ? 'application/wasm' : 'application/javascript; charset=utf-8'
            );
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            fs.createReadStream(filePath).pipe(res);
          });
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const coreDir = path.resolve(__dirname, 'node_modules/@ffmpeg/core/dist/esm');
          const distCoreDir = path.resolve(__dirname, 'dist/ffmpeg-core');
          if (fs.existsSync(coreDir)) {
            fs.mkdirSync(distCoreDir, {recursive: true});
            for (const fileName of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) {
              const src = path.join(coreDir, fileName);
              if (fs.existsSync(src)) {
                fs.copyFileSync(src, path.join(distCoreDir, fileName));
              }
            }
          }
        },
      },
      // Serves and bundles onnxruntime-web WASM assets locally under /ort-wasm/
      // so in-browser Whisper initializes quickly and reliably without external CDN blocks.
      {
        name: 'local-ort-wasm-assets',
        configureServer(server) {
          const ortDir = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
          server.middlewares.use('/ort-wasm', (req, res, next) => {
            const rawUrl = (req.url || '/').split('?')[0];
            const fileName = path.basename(rawUrl);
            if (
              !fileName.startsWith('ort-wasm') ||
              (!fileName.endsWith('.mjs') && !fileName.endsWith('.wasm'))
            ) {
              return next();
            }
            const filePath = path.join(ortDir, fileName);
            if (!fs.existsSync(filePath)) {
              return next();
            }
            res.setHeader(
              'Content-Type',
              fileName.endsWith('.wasm')
                ? 'application/wasm'
                : 'application/javascript; charset=utf-8'
            );
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            fs.createReadStream(filePath).pipe(res);
          });
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const ortDir = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
          const distOrtDir = path.resolve(__dirname, 'dist/ort-wasm');
          const filesToCopy = [
            'ort-wasm-simd-threaded.asyncify.mjs',
            'ort-wasm-simd-threaded.asyncify.wasm',
          ];
          if (fs.existsSync(ortDir)) {
            fs.mkdirSync(distOrtDir, {recursive: true});
            for (const fileName of filesToCopy) {
              const src = path.join(ortDir, fileName);
              if (fs.existsSync(src)) {
                fs.copyFileSync(src, path.join(distOrtDir, fileName));
              }
            }
          }
        },
      },
    ],
    optimizeDeps: {
      exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util', '@ffmpeg/core'],
    },
    worker: {
      format: 'es' as const,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // Allow proxied Cloud Run preview host headers in Vite 8
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      allowedHosts: true as const,
    },
  };
});

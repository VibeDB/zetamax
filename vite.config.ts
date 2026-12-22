import { build as bundle } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vitest/config';
import { viteStaticCopy } from 'vite-plugin-static-copy';

const root = dirname(fileURLToPath(import.meta.url));
const vadDist = resolve(root, 'node_modules/@ricky0123/vad-web/dist');
const vadWasm = resolve(root, 'node_modules/@ricky0123/vad-web/node_modules/onnxruntime-web/dist');
const whisperWasm = resolve(root, 'node_modules/@huggingface/transformers/dist');

export default defineConfig({
  base: '/zetamax/',
  plugins: process.env.VITEST ? [] : [rnnoiseWorklet(), dropBundledWhisperWasm(), ...voiceAssets()],
  optimizeDeps: {
    exclude: ['@huggingface/transformers', '@ricky0123/vad-web', 'onnxruntime-web'],
  },
  build: {
    chunkSizeWarningLimit: 7000,
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});

function voiceAssets(): Plugin[] {
  const flat = (src: string, dest: string) => ({ src, dest, rename: { stripBase: true as const } });
  return viteStaticCopy({
    targets: [
      flat(resolve(vadDist, 'silero_vad_v5.onnx'), 'vad'),
      flat(resolve(vadWasm, 'ort-wasm-simd-threaded.wasm'), 'vad'),
      flat(resolve(vadWasm, 'ort-wasm-simd-threaded.mjs'), 'vad'),
      flat(resolve(whisperWasm, 'ort-wasm-simd-threaded.jsep.wasm'), 'whisper'),
      flat(resolve(whisperWasm, 'ort-wasm-simd-threaded.jsep.mjs'), 'whisper'),
    ],
  });
}

/** The runtime loads Whisper wasm from dist/whisper, so the hashed copy is unused. */
function dropBundledWhisperWasm(): Plugin {
  return {
    name: 'drop-bundled-whisper-wasm',
    generateBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) {
        if (name.includes('ort-wasm-simd-threaded.jsep') && name.endsWith('.wasm')) delete bundle[name];
      }
    },
  };
}

/** Bundle RNNoise into one classic script. The wasm is inlined and single-threaded. */
function rnnoiseWorklet(): Plugin {
  let code = '';
  const entry = resolve(root, 'node_modules/@timephy/rnnoise-wasm/dist/NoiseSuppressorWorklet.js');
  return {
    name: 'rnnoise-worklet',
    async buildStart() {
      const result = await bundle({
        absWorkingDir: root,
        entryPoints: [entry],
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: 'es2022',
        write: false,
        legalComments: 'none',
        logLevel: 'silent',
        define: { 'import.meta.url': '"file:///rnnoise-worklet.js"' },
      });
      code = result.outputFiles[0]?.text ?? '';
      if (!code.includes('registerProcessor')) throw new Error('RNNoise worklet did not bundle.');
    },
    configureServer(server) {
      const serve = (request: { url?: string }, response: { setHeader: (name: string, value: string) => void; end: (body: string) => void }, next: () => void) => {
        const path = request.url?.split('?')[0] ?? '';
        if (path !== '/rnnoise-worklet.js' && path !== '/zetamax/rnnoise-worklet.js') {
          next();
          return;
        }
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        response.end(code);
      };
      server.middlewares.use(serve);
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'rnnoise-worklet.js', source: code });
    },
  };
}

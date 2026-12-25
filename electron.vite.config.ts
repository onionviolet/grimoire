import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'path';
import { devSlotConfig } from './electron/main/devSlot';

const { vitePort } = devSlotConfig();

// Bake the social Worker URL at build time. Dev runs (electron-vite dev) fall
// back to wrangler's local port. Production builds (electron-vite build, used
// by all package:* scripts) REQUIRE GRIMOIRE_SOCIAL_BASE_URL to be set:
// otherwise we'd ship installers that try to talk to localhost:8787 in user
// homes. The build fails loudly rather than silently producing a broken
// social experience.
function resolveSocialBaseUrl(mode: string): string {
    const env = process.env['GRIMOIRE_SOCIAL_BASE_URL'];
    if (mode === 'production') {
        if (!env) {
            throw new Error(
                'GRIMOIRE_SOCIAL_BASE_URL must be set for production builds. ' +
                'Set it to your Cloudflare Worker URL (e.g. ' +
                'https://grimoire-social.example.workers.dev) before running ' +
                'electron-vite build / pnpm package:*.'
            );
        }
        if (!env.startsWith('https://')) {
            throw new Error(
                `GRIMOIRE_SOCIAL_BASE_URL must be https:// in production builds (got "${env}").`
            );
        }
        return env.replace(/\/+$/, '');
    }
    return env?.replace(/\/+$/, '') ?? 'http://localhost:8787';
}

export default defineConfig(({ mode }) => {
    const SOCIAL_BASE_URL = resolveSocialBaseUrl(mode);
    return {
    main: {
        plugins: [{
            // The Electron wrapper imports 'electron', which workers cannot load.
            // Give the engine worker the plain package the wrapper is built on.
            name: 'filter-engine-worker-without-electron',
            enforce: 'pre' as const,
            async resolveId(source: string, importer: string | undefined) {
                if (source !== '@ghostery/adblocker-electron' || !importer?.endsWith('browserFilterEngineWorker.ts')) return null;
                const wrapper = await this.resolve(source, importer, { skipSelf: true });
                return wrapper && this.resolve('@ghostery/adblocker', wrapper.id, { skipSelf: true });
            },
        }],
        define: {
            'process.env.GRIMOIRE_SOCIAL_BASE_URL': JSON.stringify(SOCIAL_BASE_URL),
            // LOCAL FORK BUILD MARKER. Baked at build time so the packaged app
            // knows it is not stock Grimoire and must not update itself from
            // upstream's release feed (which would replace this build, and every
            // patch in it, with the official one). See services/updater.ts.
            'process.env.GRIMOIRE_FORK_BUILD': JSON.stringify(
                process.env['GRIMOIRE_FORK_BUILD'] ?? ''
            ),
        },
        build: {
            outDir: 'dist/main',
            externalizeDeps: {
                // @grimoire/social-types and zod are bundled because
                // electron-builder.yml's files allowlist drops pure-JS
                // node_modules, so any externalized prod dep would be missing
                // from app.asar at runtime. @xhayper/discord-rpc (and its pure-JS
                // dependency tree: @discordjs/rest, discord-api-types,
                // @vladfrangu/async_event_emitter) is bundled for the same reason:
                // it's a runtime dependency of the main process but lives only under
                // pnpm's .pnpm store, so allowlisting it in electron-builder.yml is
                // unreliable. Externalizing it shipped a launch crash in 1.15.1
                // (ERR_MODULE_NOT_FOUND from app.asar). The fork also bundles yaml and
                // @ghostery/adblocker-electron (plus its ws dependency) for that reason.
                exclude: [
                    'https-proxy-agent',
                    'socks-proxy-agent',
                    'acorn',
                    'electron-updater',
                    'electron-log',
                    '@grimoire/social-types',
                    '@modelcontextprotocol/server',
                    '@modelcontextprotocol/node',
                    'zod',
                    'yaml',
                    'meshoptimizer',
                    'three',
                    '@xhayper/discord-rpc',
                    '@ghostery/adblocker-electron',
                ],
            },
            rolldownOptions: {
                input: {
                    index: resolve(__dirname, 'electron/main/index.ts'),
                    vpkSafetyWorker: resolve(__dirname, 'electron/main/services/vpkSafetyWorker.ts'),
                    heroParticleWorker: resolve(__dirname, 'electron/main/services/heroParticleWorker.ts'),
                    hideoutBundleWorker: resolve(__dirname, 'electron/main/services/hideoutBundleWorker.ts'),
                    browserFilterEngineWorker: resolve(__dirname, 'electron/main/services/browserFilterEngineWorker.ts'),
                },
            },
        },
    },
    preload: {
        build: {
            outDir: 'dist/preload',
            lib: {
                entry: resolve(__dirname, 'electron/preload/index.ts'),
                formats: ['cjs'],
                fileName: () => 'index.js',
            },
            rolldownOptions: {
                external: ['electron'],
            },
        },
    },
    renderer: {
        root: '.',
        base: './',
        build: {
            outDir: 'dist/renderer',
            rolldownOptions: {
                input: {
                    index: resolve(__dirname, 'index.html'),
                },
            },
        },
        plugins: [react(), tailwindcss()],
        server: {
            host: '127.0.0.1',
            port: vitePort,
            // A second agent must never silently drive the first agent's Vite
            // server. Pick a slot instead of accepting Vite's fallback port.
            strictPort: true,
            watch: {
                // The flatpak-builder ostree cache contains symlink loops
                // (udev/watch) that crash chokidar with ELOOP, killing the dev
                // server moments after it binds.
                ignored: ['**/.flatpak-builder/**', '**/dist/**', '**/release/**'],
            },
        },
    },
    };
});

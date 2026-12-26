import { bindings, defineConfig, exports, triggers } from 'cf/config'

export default defineConfig({
  worker: {
    name: 'antidraw-experiments',
    compatibilityDate: '2026-11-01',
    entrypoint: 'worker.js',
    // for the headers that Vite needs
    assets: { runWorkerFirst: true },
    // More specific than the *.antidraw.app/* of the published sites, so it wins.
    // No site may be called "experiments".
    triggers: [
      triggers.fetch({
        pattern: 'experiments.antidraw.app/*',
        zone: 'antidraw.app',
      }),
    ],
    env: {
      TABS: bindings.durableObject({
        worker: 'antidraw-experiments',
        exportName: 'Tab',
      }),
      ASSETS: bindings.assets(),
    },
    exports: { Tab: exports.durableObject({ storage: 'sqlite' }) },
  },
})

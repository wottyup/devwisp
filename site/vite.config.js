import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Share the workbench composer and file review styles without its page layout or global resets.
const appStyles = fileURLToPath(new URL('../src/styles.css', import.meta.url))
const levelBarsLicense = new URL('../public/third-party/ui-moments-level-bars-LICENSE.txt', import.meta.url)
const composerStyles = {
  postcssPlugin: 'devwisp-composer',
  AtRule: {
    async 'devwisp-composer'(marker, { postcss, result }) {
      result.messages.push({ type: 'dependency', plugin: 'devwisp-composer', file: appStyles })
      const sheet = postcss.parse(await readFile(appStyles, 'utf8'), { from: appStyles })
      // Portal menus inherit these tokens from their theme wrapper in the workbench.
      sheet.walkRules(rule => {
        const selectors = rule.selectors.filter(selector =>
          /^\.remote-shell--theme-(?:dark|light)$/.test(selector))
        const tokens = rule.nodes.filter(node =>
          node.type === 'decl' && node.prop.startsWith('--composer-menu-'))
        if (!selectors.length || !tokens.length) return
        const copy = rule.clone({ nodes: tokens.map(token => token.clone()) })
        copy.selectors = selectors
        marker.before(copy)
      })
      sheet.walkRules(rule => {
        const selectors = rule.selectors.filter(selector => {
          if (/^\.remote-shell(?:\.remote-shell)?--theme-(?:warm|custom|retro|pixel|chinese-retro)/.test(selector)) return false
          // Global color resets mention the diff inside :not(). Only include the card's own rules.
          if (selector.includes('.file-change-card')) {
            return selector.startsWith('.file-change-card')
              || selector.startsWith('.remote-shell:is(')
              || selector.startsWith('.remote-shell--theme-light .file-change-card')
          }
          return /\.(?:message-composer|composer-(?:input-stack|editor|resize|queue|edit-|footer-start|preferences|menu|new-thread|actions|schedule|image|token-usage)|attach-button|send-button|image-input)/.test(selector)
        })
        if (!selectors.length) return
        let copy = rule.clone()
        copy.selectors = selectors
        for (let parent = rule.parent; parent.type === 'atrule'; parent = parent.parent) {
          copy = parent.clone({ nodes: [] }).append(copy)
        }
        marker.before(copy)
      })
      sheet.walkAtRules('keyframes', frames => {
        if (frames.params === 'composer-fill-breathe') marker.before(frames.clone())
      })
      marker.remove()
    },
  },
}

export default defineConfig({
  plugins: [react()],
  esbuild: { legalComments: 'inline' },
  build: {
    rollupOptions: {
      output: {
        // README video links keep the same URL across site builds.
        assetFileNames(asset) {
          if (asset.names.some(name => name.endsWith('.mp4'))) return 'demos/[name][extname]'
          return 'assets/[name]-[hash][extname]'
        },
        manualChunks: {
          react: ['react-dom/client'],
          motion: ['motion/react'],
          controls: ['@base-ui/react/popover', '@base-ui/react/tabs'],
        },
        async banner(chunk) {
          if (!chunk.moduleIds.some(id => id.endsWith('/common/LevelBars.tsx'))) return ''
          return '/*! ' + await readFile(levelBarsLicense, 'utf8') + ' */'
        },
      },
    },
  },
  css: { postcss: { plugins: [composerStyles] } },
  resolve: {
    alias: [
      // Embedded controls follow the site's language without loading workbench storage.
      { find: /^(?:\.\.\/)+lib\/uiLanguage$/, replacement: fileURLToPath(new URL('./composerLanguage.js', import.meta.url)) },
    ],
  },
  server: {
    fs: {
      allow: [
        fileURLToPath(new URL('../', import.meta.url)),
        fileURLToPath(new URL('../../unified-footer/dist/assets/', import.meta.url)),
      ],
    },
  },
})

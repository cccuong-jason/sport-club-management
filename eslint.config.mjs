import js from '@eslint/js'
import nextPlugin from '@next/eslint-plugin-next'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import scm from './tooling/eslint/scm-plugin.mjs'

const restrict = (patterns) => ['error', { patterns }]

const WEB_IMPORT_RULES = [
  {
    group: ['@scm/api', '@scm/api/*', '**/apps/api/**'],
    message: 'web talks to core directly on the server; never imports api.',
  },
  {
    group: ['@scm/core/src/*', '@scm/contract/*', '**/packages/**'],
    message: 'Use package entries, not deep paths.',
  },
]

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/.turbo/**',
      '**/dist/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/next-env.d.ts',
      '**/drizzle/**',
      // The vision library as its package ships it, copied by scripts/vision-files.mjs.
      'apps/web/public/vision/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: { scm },
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'none',
          ignoreRestSiblings: true,
        },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      // Code is English; Vietnamese copy lives only in apps/web/src/messages/*.json.
      'scm/no-vietnamese': 'error',
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },

  // ---- Layer rules -------------------------------------------------------
  // web -> core/contract, api -> core/contract, core -> contract, contract -> zod.
  {
    files: ['packages/contract/src/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportDeclaration[source.value!=/^(zod|\\.{1,2}\\/.*)$/]',
          message: '@scm/contract imports only zod (and its own files).',
        },
        {
          selector: 'ExportAllDeclaration[source.value!=/^\\.{1,2}\\/.*$/]',
          message: '@scm/contract re-exports only its own files.',
        },
      ],
    },
  },
  {
    // The card's drawing and colours: the web, the shared picture and the app use the same.
    files: ['packages/card/src/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: ':matches(ImportDeclaration, ExportAllDeclaration)[source.value!=/^\\.\\//]',
          message: '@scm/card has no dependencies.',
        },
      ],
    },
  },
  {
    files: ['packages/core/**'],
    rules: {
      'no-restricted-imports': restrict([
        {
          group: ['@scm/web', '@scm/web/*', '@scm/api', '@scm/api/*', '@scm/worker'],
          message: 'core never imports apps.',
        },
        { group: ['@scm/crawler', '@scm/crawler/*'], message: 'core never imports the crawler.' },
        {
          group: ['next', 'next/*', 'react', 'react-dom', 'react/*', '@clerk/*', 'hono', 'hono/*'],
          message: 'core is framework-free.',
        },
        { group: ['**/apps/**'], message: 'core never imports apps.' },
        { group: ['@scm/contract/*'], message: "Import '@scm/contract' (public entry)." },
      ]),
    },
  },
  {
    // The crawler is pure pipeline logic behind interfaces; apps/worker binds it to
    // @scm/core (database, storage) and pg-boss.
    files: ['packages/crawler/**'],
    rules: {
      'no-restricted-imports': restrict([
        {
          group: ['@scm/core', '@scm/core/*'],
          message: 'crawler is database-free; apps/worker adapts @scm/core to its interfaces.',
        },
        {
          group: ['@scm/web', '@scm/web/*', '@scm/api', '@scm/api/*', '@scm/worker', '**/apps/**'],
          message: 'packages never import apps.',
        },
        {
          group: ['next', 'next/*', 'react', 'react-dom', 'react/*', '@clerk/*', 'hono', 'hono/*'],
          message: 'crawler is framework-free.',
        },
        { group: ['@scm/contract/*'], message: "Import '@scm/contract' (public entry)." },
      ]),
    },
  },
  {
    files: ['apps/worker/**'],
    rules: {
      'no-restricted-imports': restrict([
        {
          group: [
            '@scm/web',
            '@scm/web/*',
            '@scm/api',
            '@scm/api/*',
            '**/apps/web/**',
            '**/apps/api/**',
          ],
          message: 'worker never imports other apps.',
        },
        { group: ['next', 'next/*', 'react', 'react-dom'], message: 'worker is not a React app.' },
        {
          group: ['@scm/core/src/*', '@scm/crawler/src/*', '@scm/contract/*', '**/packages/**'],
          message: 'Use package entries, not deep paths.',
        },
      ]),
    },
  },
  {
    files: ['apps/api/**'],
    rules: {
      'no-restricted-imports': restrict([
        { group: ['@scm/web', '@scm/web/*', '**/apps/web/**'], message: 'api never imports web.' },
        { group: ['next', 'next/*', 'react', 'react-dom'], message: 'api is not a React app.' },
        {
          group: ['@scm/core/src/*', '@scm/contract/*', '**/packages/**'],
          message: 'Use package entries, not deep paths.',
        },
      ]),
    },
  },
  {
    // The edge Workers run on Cloudflare in front of the stack (ADR 0050): a self-contained
    // proxy, no workspace code in the bundle.
    files: ['apps/edge/**'],
    rules: {
      'no-restricted-imports': restrict([
        {
          group: ['@scm/*', '**/apps/**', '**/packages/**'],
          message: 'apps/edge is a self-contained proxy; it imports no workspace package.',
        },
      ]),
    },
  },
  {
    // CI and deploy checks read the repository as text and JSON; they never load app code.
    files: ['tooling/ci/**'],
    rules: {
      'no-restricted-imports': restrict([
        {
          group: ['@scm/*', '**/apps/**', '**/packages/**'],
          message: 'tooling/ci reads files; it never imports workspace packages or apps.',
        },
      ]),
    },
  },
  {
    files: ['apps/web/**'],
    rules: {
      'no-restricted-imports': restrict([
        ...WEB_IMPORT_RULES,
        { group: ['mongoose'], message: 'Data access goes through @scm/core repositories.' },
      ]),
    },
  },

  // ---- Web app -----------------------------------------------------------
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { '@next/next': nextPlugin, 'react-hooks': reactHooks },
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    settings: { next: { rootDir: 'apps/web' } },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@next/next/no-html-link-for-pages': 'off', // app router only
      'scm/client-no-server-core': 'error',
    },
  },
  {
    files: ['apps/web/src/**/*.tsx', 'apps/web/src/components/**/*.ts', 'apps/web/src/app/**/*.ts'],
    rules: { 'scm/no-color-literals': 'error' },
  },
  {
    files: ['apps/web/tests/**', 'apps/web/e2e/**', 'apps/web/src/**/*.test.*'],
    rules: { 'scm/no-color-literals': 'off' },
  },
)

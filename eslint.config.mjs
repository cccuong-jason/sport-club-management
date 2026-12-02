import js from '@eslint/js'
import nextPlugin from '@next/eslint-plugin-next'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import scm from './tooling/eslint/scm-plugin.mjs'

/**
 * Files that still use `any` from the Mongoose era. They are rewritten on top
 * of @scm/core repositories in phase 0 PR 3, which must empty this list.
 * Do not add to it.
 */
const LEGACY_ANY_FILES = [
  'apps/web/src/app/\\[locale\\]/\\(main\\)/attendance/actions.ts',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/attendance/\\[eventId\\]/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/calendar/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/dashboard/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/events/\\[eventId\\]/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/events/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/funds/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/leaderboard/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/match-payments/actions.ts',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/match-payments/\\[matchId\\]/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/notifications/actions.ts',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/profile/actions.ts',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/profile/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/reports/attendance/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/seasons/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/team/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/voting/actions.ts',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/voting/\\[matchId\\]/page.tsx',
  'apps/web/src/app/\\[locale\\]/\\(main\\)/voting/page.tsx',
  'apps/web/src/app/\\[locale\\]/onboarding/actions.ts',
  'apps/web/src/app/\\[locale\\]/onboarding/SearchClubForm.tsx',
  'apps/web/src/components/dashboard/RecentSales.tsx',
  'apps/web/src/components/events/CreateEventForm.tsx',
  'apps/web/src/components/funds/AddTransactionForm.tsx',
  'apps/web/src/components/funds/AssignPenaltyForm.tsx',
  'apps/web/src/components/funds/MonthlyFundsList.tsx',
  'apps/web/src/components/funds/PenaltiesList.tsx',
  'apps/web/src/components/match-payments/PaymentRow.tsx',
  'apps/web/src/components/notifications/NotificationCenter.tsx',
  'apps/web/src/components/team/MemberCard.tsx',
  'apps/web/src/components/team/TeamList.tsx',
  'apps/web/src/components/voting/VotingForm.tsx',
  'apps/web/src/i18n/request.ts',
  'apps/web/src/lib/auth-user.ts',
  'apps/web/src/lib/db.ts',
]

/** Mongoose models and connection, deleted in phase 0 PR 3. Do not add to it. */
const LEGACY_MONGOOSE_FILES = ['apps/web/src/models/**', 'apps/web/src/lib/db.ts']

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
    files: ['packages/core/**'],
    rules: {
      'no-restricted-imports': restrict([
        {
          group: ['@scm/web', '@scm/web/*', '@scm/api', '@scm/api/*'],
          message: 'core never imports apps.',
        },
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
    files: ['apps/web/**'],
    ignores: LEGACY_MONGOOSE_FILES,
    rules: {
      'no-restricted-imports': restrict([
        ...WEB_IMPORT_RULES,
        { group: ['mongoose'], message: 'Data access goes through @scm/core repositories.' },
      ]),
    },
  },
  {
    files: LEGACY_MONGOOSE_FILES,
    rules: { 'no-restricted-imports': restrict(WEB_IMPORT_RULES) },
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
  {
    files: LEGACY_ANY_FILES,
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
)

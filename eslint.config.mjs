// ESLint dos gates do Balcão (detalhe em GATES.md):
//   G2  lint sem erro e sem warning em api/ e web/ (o orquestrador roda com --max-warnings 0)
//   G5  process.env só em api/src/config/; import.meta.env só em web/src/config/
//   G11 endereço fixo (host, porta, pasta temporária) só nas pastas de configuração
// Vale para TypeScript e JavaScript (.ts .tsx .mts .cts .js .jsx .mjs .cjs): um arquivo .js nas
// pastas do código não escapa das regras. Nenhum arquivo de api/ ou web/ fica de fora. As pastas
// config/ ficam fora só de G5 e G11, porque é a exceção que essas regras definem; o lint comum
// (G2) vale para elas também.
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import balcao from './scripts/gates/eslint-plugin-balcao.mjs'

const EXTENSIONS = '{ts,tsx,mts,cts,js,jsx,mjs,cjs}'
const JS_EXTENSIONS = '{js,jsx,mjs,cjs}'
const CODE_FILES = [`**/*.${EXTENSIONS}`]
const SRC_FILES = [`api/src/**/*.${EXTENSIONS}`, `web/src/**/*.${EXTENSIONS}`]
const CONFIG_FOLDERS = ['api/src/config/**', 'web/src/config/**']

export default defineConfig(
  { ignores: ['**/node_modules/', '**/dist/'] },
  {
    // Comentário de supressão não vale: inline config é ignorado e denunciado.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
  },
  {
    files: CODE_FILES,
    extends: [js.configs.recommended, tseslint.configs.recommended],
    rules: {
      // Parâmetro exigido pela assinatura (ex.: o next do tratador de erro do Express) pode ser
      // marcado com _; variável, import e catch sem uso não têm exceção.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { vars: 'all', args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'all', ignoreRestSiblings: false },
      ],
      '@typescript-eslint/no-explicit-any': ['error', { ignoreRestArgs: false }],
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-expect-error': true, 'ts-ignore': true, 'ts-nocheck': true, 'ts-check': false },
      ],
    },
  },
  {
    // JavaScript não passa pelo tsc: o no-undef do ESLint fica ligado, com os globais de cada lado.
    files: [`**/*.${JS_EXTENSIONS}`],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  },
  { files: [`api/**/*.${JS_EXTENSIONS}`], languageOptions: { globals: globals.node } },
  { files: [`web/**/*.${JS_EXTENSIONS}`], languageOptions: { globals: globals.browser } },
  {
    files: SRC_FILES,
    ignores: CONFIG_FOLDERS,
    plugins: { balcao },
    rules: {
      'balcao/env-fora-da-config': 'error',
      'balcao/endereco-fixo': 'error',
    },
  },
)

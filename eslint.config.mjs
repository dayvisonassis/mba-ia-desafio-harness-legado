// ESLint dos gates do Balcão (detalhe em GATES.md):
//   G2  lint sem erro e sem warning em api/ e web/ (o orquestrador roda com --max-warnings 0)
//   G5  process.env só em api/src/config/; import.meta.env só em web/src/config/
//   G11 endereço fixo (host, porta, pasta temporária) só nas pastas de configuração
// Nenhum arquivo de api/ ou web/ fica de fora. As pastas config/ ficam fora só de G5 e G11,
// porque é a exceção que essas regras definem; o lint comum (G2) vale para elas também.
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'
import balcao from './scripts/gates/eslint-plugin-balcao.mjs'

const TS_FILES = ['**/*.{ts,tsx,mts,cts}']
const SRC_FILES = ['api/src/**/*.{ts,tsx,mts,cts}', 'web/src/**/*.{ts,tsx,mts,cts}']
const CONFIG_FOLDERS = ['api/src/config/**', 'web/src/config/**']

export default defineConfig(
  { ignores: ['**/node_modules/', '**/dist/'] },
  {
    // Comentário de supressão não vale: inline config é ignorado e denunciado.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
  },
  {
    files: TS_FILES,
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
    files: SRC_FILES,
    ignores: CONFIG_FOLDERS,
    plugins: { balcao },
    rules: {
      'balcao/env-fora-da-config': 'error',
      'balcao/endereco-fixo': 'error',
    },
  },
)

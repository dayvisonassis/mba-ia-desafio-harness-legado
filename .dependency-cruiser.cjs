// dependency-cruiser dos gates do Balcão: G4, G6, G7, G8, G9 e G12 (detalhe em GATES.md).
// O orquestrador roda: depcruise --config .dependency-cruiser.cjs --output-type json api web
//
// tsPreCompilationDeps: true analisa o TypeScript antes da compilação, então imports só de tipo
// (import type, import { type X }, export type ... from) contam como dependência. Sem isso eles
// somem na compilação e G6/G8 deixariam passar justamente esse caso.
//
// Pacotes são reconhecidos pelo caminho em node_modules E pelo nome escrito no import: um
// pacote que nem está instalado (import não resolvido) também é barrado.

const PRISMA = ['(^|/)node_modules/(@prisma/client|\\.prisma)(/|$)', '^@prisma/client(/|$)']
const HTTP_FRAMEWORK = [
  '(^|/)node_modules/(@types/)?(express|express-serve-static-core|multer)(/|$)',
  '^(express|express-serve-static-core|multer)(/|$)',
]
const OPENAI = ['(^|/)node_modules/openai(/|$)', '^openai(/|$)']

module.exports = {
  forbidden: [
    {
      name: 'G4-http-sem-banco',
      comment: 'Nada em api/src/http/ importa @prisma/client nem api/src/repositories/: rota fala com serviço.',
      severity: 'error',
      from: { path: '^api/src/http/' },
      to: { path: ['^api/src/repositories/', ...PRISMA] },
    },
    {
      name: 'G6-servico-sem-http',
      comment: 'Nada em api/src/services/ importa express, multer ou api/src/http/, nem só tipo.',
      severity: 'error',
      from: { path: '^api/src/services/' },
      to: { path: ['^api/src/http/', ...HTTP_FRAMEWORK] },
    },
    {
      name: 'G7-openai-so-em-integrations',
      comment: 'O pacote openai só é importado em api/src/integrations/.',
      severity: 'error',
      from: { path: '^(api|web)/', pathNot: '^api/src/integrations/' },
      to: { path: OPENAI },
    },
    {
      name: 'G8-web-sem-api',
      comment: 'Nada em web/ importa arquivos de api/, nem só tipo.',
      severity: 'error',
      from: { path: '^web/' },
      to: { path: ['^api/', '^(\\.\\./)+api/'] },
    },
    {
      name: 'G9-sem-ciclo',
      comment: 'Nenhum import circular em api/src/ nem em web/src/ (imports só de tipo contam).',
      severity: 'error',
      from: { path: '^(api/src|web/src)/' },
      to: { circular: true },
    },
    {
      name: 'G12-prisma-so-em-repositories',
      comment:
        'Regra própria: em api/src/, @prisma/client só é importado em repositories/ (em http/ quem barra é a G4).',
      severity: 'error',
      from: { path: '^api/src/', pathNot: '^api/src/(repositories|http)/' },
      to: { path: PRISMA },
    },
  ],
  options: {
    doNotFollow: { path: '(^|/)node_modules/' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
      extensions: ['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.json'],
    },
  },
}

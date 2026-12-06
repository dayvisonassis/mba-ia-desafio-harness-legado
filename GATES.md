# GATES.md — os gates do Balcão

Detalhe dos gates citados no [AGENTS.md](AGENTS.md). Os gates são verificações determinísticas:
passam ou falham, sempre do mesmo jeito, e dizem qual regra e qual arquivo.

## Como rodar

```bash
./balcao gates                 # todas as regras (G1 a G12)
./balcao gates --only G1,G2    # só as regras pedidas
```

- Roda **todas** as verificações, mesmo quando uma falha (as ferramentas rodam em paralelo; ~5 s).
- Para cada grupo, mostra o resultado e o detalhe (`arquivo: linha:coluna mensagem`).
- Termina com a lista de violações, **uma linha por violação**:
  - `<ID> <arquivo>` — ex.: `G4 api/src/http/routes/stats.ts`
  - dependência sem uso: `G10 <package.json> <dependência>` — ex.: `G10 api/package.json left-pad`
- Código de saída: `0` tudo passou; `1` alguma violação **ou** alguma ferramenta não rodou (ferramenta
  que quebra é falha, nunca aprovação: a lista traz `<ID> (a ferramenta não rodou; veja acima)`);
  `2` uso errado.
- O `./balcao gates` instala as dependências com `npm ci` se faltarem; o orquestrador é
  `scripts/gates/run.mjs`.

**Hook de pre-commit:** `.githooks/pre-commit` roda todos os gates (G1 tipos e G2 lint inclusive)
sobre `api/` e `web/` inteiros e recusa o commit se algum falhar. O `./balcao up` o ativa
(`git config core.hooksPath .githooks`, que vale para todas as worktrees do clone).

**Provas das regras** (exigem `git status` limpo; plantam, rodam, conferem e desfazem):

```bash
bash kit-gates/verificar.sh . "./balcao gates"        # kit do desafio + exemplos de G11 e G12
bash kit-gates/variantes.sh . "./balcao gates"        # 48 outras formas de escrever as violações
bash kit-gates/verificar.sh . "./balcao gates" G11    # só uma regra
```

Rode os dois **sempre** que mexer na configuração de uma ferramenta de gate: uma opção errada pode
desligar uma regra sem aviso, e os gates continuam passando.

## As regras

| ID | Invariante | Escopo | Ferramenta | Configuração |
|---|---|---|---|---|
| G1 | Zero erro de tipo | `api/` (`src`, `prisma`, `test`) e `web/src` | `tsc --noEmit` (TypeScript de cada pacote) | `api/tsconfig.json`, `web/tsconfig.json` |
| G2 | Lint sem erro e sem warning: variável, import e `catch` sem uso, `any` explícito, comentário de supressão | `api/` e `web/` inteiros, TypeScript e JavaScript | ESLint 10 + typescript-eslint 8, `--max-warnings 0`, `noInlineConfig` | `eslint.config.mjs` |
| G3 | Testes unitários da API rodam e passam (teste pulado e erro não tratado durante o teste contam como falha) | `api/src/**/*.test.ts` | Vitest, relatório JSON | `api/vitest.config.mts` |
| G4 | `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/` | `api/src/http/` | dependency-cruiser | `.dependency-cruiser.cjs` |
| G5 | `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/` | `api/src/`, `web/src/` | regra ESLint própria (AST + escopo) | `scripts/gates/eslint-plugin-balcao.mjs` |
| G6 | `api/src/services/` não importa `express`, `multer` nem `api/src/http/`, nem só tipo | `api/src/services/` | dependency-cruiser | `.dependency-cruiser.cjs` |
| G7 | `openai` só é importado em `api/src/integrations/` | `api/`, `web/` | dependency-cruiser | `.dependency-cruiser.cjs` |
| G8 | Nada em `web/` importa `api/`, nem só tipo | `web/` | dependency-cruiser | `.dependency-cruiser.cjs` |
| G9 | Nenhum import circular (ciclo só de tipo também conta) | `api/src/`, `web/src/` | dependency-cruiser (`circular`) | `.dependency-cruiser.cjs` |
| G10 | Nenhum arquivo, export (inclusive de tipo) ou dependência (inclusive dev) sem uso; `optionalDependencies` e `peerDependencies` não são aceitas, porque o knip não verifica o uso delas | `api/`, `web/` | knip 6 | `api/knip.json`, `web/knip.json` |
| G11 | **Própria:** nenhum endereço fixo (host, porta, pasta temporária) fora da configuração | `api/src/`, `web/src/` | regra ESLint própria | `scripts/gates/eslint-plugin-balcao.mjs` |
| G12 | **Própria:** em `api/src/`, `@prisma/client` só é importado em `api/src/repositories/` | `api/src/` (em `http/`, quem barra é a G4) | dependency-cruiser | `.dependency-cruiser.cjs` |

Detalhes que fazem as regras valerem para além dos exemplos do kit:

- **Nada fica de fora.** Nenhuma configuração exclui arquivo de `api/` ou `web/` (só `node_modules`
  e `dist`), e as regras de lint, env, endereço e código morto valem para TypeScript e JavaScript
  (`.ts .tsx .mts .cts .js .jsx .mjs .cjs`): um `.js` nas pastas do código não escapa. A única exceção é a que a própria regra define: `api/src/config/` e `web/src/config/`
  ficam fora de G5 e G11 (e continuam no lint comum).
- **Import só de tipo conta** (G4, G6, G8, G9, G12): o dependency-cruiser roda com
  `tsPreCompilationDeps: true`, que analisa o TypeScript antes de os tipos sumirem. Contam
  `import type`, `import { type X }`, `export type ... from`, `export ... from`, `import * as`,
  `require()` e `import()` dinâmico.
- **Pacote não instalado também é barrado** (G4, G6, G7, G12): a regra casa o caminho em
  `node_modules` e o nome escrito no import (ex.: `openai` importado no front, onde nem existe).
- **G5 olha a AST, não o texto:** pega `process.env.X`, `process.env['X']`, `process['env']`,
  `const { X } = process.env`, `const { env } = process`, apelido (`const p = process`),
  `globalThis.process.env`, `import { env } from 'node:process'`, `require('process').env`,
  `import.meta.env.X`, `import.meta['env']`, `const { X } = import.meta.env`,
  `const { env } = import.meta`. Comentário e string não contam.
- **Erro assíncrono em teste conta (G3):** promessa rejeitada sem `await` ou `throw`/`expect` dentro
  de `setTimeout` fazem o vitest falhar sem marcar teste nenhum; o gate lê a origem do erro na saída
  do vitest e aponta o arquivo de teste.
- **Comentário de supressão não funciona:** `noInlineConfig` faz o ESLint ignorar `eslint-disable`
  e denunciá-lo; `@ts-ignore`, `@ts-expect-error` e `@ts-nocheck` são barrados pela G2.

## As regras próprias

### G11 — nenhum endereço fixo fora da configuração

**Motivação.** O Balcão achava que era a única cópia no mundo: porta `4000` de reserva em
`main.ts`, CORS fixo em `http://localhost:5173` (`http/app.ts`), anexos em `/tmp/balcao/uploads`
(`services/attachment-service.ts`) e a URL `http://localhost:4000` repetida em três arquivos do
front. Na segunda worktree, cada um virou conflito: o front de uma cópia falando com a API da outra,
os anexos das duas misturados na mesma pasta. Endereço vem da configuração, que o `./balcao up`
preenche por cópia.

**O que barra**, fora de `api/src/config/` e `web/src/config/`: string, template ou texto JSX com
`localhost`, `127.x.x.x`, `0.0.0.0`, `::1`, URL com porta (`proto://host:porta`) ou pasta
temporária fixa (`/tmp`, `/var/tmp`, `/private/tmp`, `/dev/shm`); `listen(<número>)`; e
`os.tmpdir()` (a pasta temporária do sistema é a mesma para todas as cópias).

**Exemplos de violação** (versionados, no formato do kit):
`kit-gates/violacoes/G11-a-url-fixa-no-front` e `kit-gates/violacoes/G11-b-pasta-temporaria-na-api`.

```bash
bash kit-gates/verificar.sh . "./balcao gates" G11
# ou à mão:
cp kit-gates/violacoes/G11-a-url-fixa-no-front/arquivos/web/src/servidor-relatorios.ts.modelo web/src/servidor-relatorios.ts
./balcao gates      # falha com: G11 web/src/servidor-relatorios.ts
rm web/src/servidor-relatorios.ts
```

### G12 — `@prisma/client` só em `api/src/repositories/`

**Motivação.** O worker de triagem abria o próprio `PrismaClient`, lendo `process.env.DATABASE_URL`
direto: um segundo pool de conexões e um segundo caminho de configuração do banco, fora da camada
de repositórios. A G4 só protege `api/src/http/`; a G12 fecha o resto de `api/src/` (serviços,
jobs, integrações, domínio, `main.ts`): o banco só é acessado por um repositório, e tipo do Prisma
não vaza para o domínio (import só de tipo também conta).

**Exemplos de violação:** `kit-gates/violacoes/G12-a-prisma-no-worker` (`new PrismaClient()` num
job) e `kit-gates/violacoes/G12-b-tipo-prisma-no-servico` (`import type { User } from '@prisma/client'`
num serviço).

```bash
bash kit-gates/verificar.sh . "./balcao gates" G12
# ou à mão:
cp kit-gates/violacoes/G12-a-prisma-no-worker/arquivos/api/src/jobs/conta-triagens.ts.modelo api/src/jobs/conta-triagens.ts
./balcao gates      # falha com: G12 api/src/jobs/conta-triagens.ts
rm api/src/jobs/conta-triagens.ts
```

## Como corrigir sem esconder

Violação se corrige no código. **Nunca**: comentário de supressão, arquivo ou pasta excluídos de uma
ferramenta, regra afrouxada ou gate editado para passar, e nunca esconder o padrão da regra —
renomear o que ela reconhece, embrulhar a chamada num helper que ela não vê, ou mover o código para
fora das pastas verificadas.

| Regra | Padrão aceito |
|---|---|
| G1, G2 | Corrija o tipo. Em vez de `any`, use o tipo certo ou `unknown` + estreitamento (`err instanceof Error`). Apague variável e import sem uso; `catch {}` sem variável quando ela não é usada. Parâmetro exigido pela assinatura (ex.: o `next` do tratador de erros do Express) pode levar `_` no nome. |
| G3 | Corrija o código ou o teste (com o motivo). Nada de `.skip`, `.todo` ou `.only`. |
| G4 | Rota → serviço → repositório. As rotas usam as instâncias de `api/src/services/container.ts`, que monta os serviços com os repositórios. |
| G5 | Leia o valor em `api/src/config/settings.ts` (ou `env.ts`, o do banco) / `web/src/config/env.ts` e importe a configuração. |
| G6 | Erro de negócio é `AppError` (`api/src/domain/errors.ts`), que o tratador de `http/errors.ts` traduz. O serviço recebe dados (`CurrentUser`, `UploadedFile`), não `Request`. |
| G7 | Chamadas à OpenAI ficam em `api/src/integrations/ai-client.ts`; o serviço chama a função exportada. |
| G8 | O front declara os tipos do contrato HTTP em `web/src/api/`. |
| G9 | Mova o que é compartilhado para um módulo de baixo (ex.: `domain/`) ou passe o valor como parâmetro (ex.: `notifyAssignee` recebe a referência já formatada). |
| G10 | Apague o que não é usado; tire o `export` do que só é usado no próprio arquivo. Dependência sem uso: apague só as entradas dela no `package.json` e no `package-lock.json` (as dela e as de dependências que só ela usava) e rode `./balcao up`, cujo `npm ci` recusa lockfile fora de sincronia. Não use `npm install`/`npm uninstall`: reescrevem metadados do lockfile inteiro (ex.: `"peer": true`). |
| G11 | Ponha o valor na configuração (`api/src/config/`, `web/src/config/`); o `./balcao up` gera os valores da cópia nos `.env`. |
| G12 | Crie ou use um repositório em `api/src/repositories/` e chame-o por um serviço. |

## Perfil de testes

Lido pelas skills `unit-test-writer` e `unit-test-validator`.

| Campo | Valor |
|---|---|
| Suíte | `api-unit` (a única suíte de testes unitários) |
| Fontes cobertas | `api/src/**/*.ts` |
| Onde ficam os testes | ao lado do código: `api/src/<pasta>/<nome>.test.ts` |
| Runner | Vitest (`api/vitest.config.mts`, `include: ['src/**/*.test.ts']`) |
| Linguagem e imports | TypeScript; `import { describe, expect, it } from 'vitest'`; imports relativos do código testado |
| Um arquivo | `cd api && npx vitest run src/services/ticket-service.test.ts` |
| Suíte inteira | `cd api && npm test` |
| Gate | G3 (e G1, G2, G10 valem para os testes como para o resto do código) |

Regras próprias dos testes unitários:

- Sem banco e sem rede: os repositórios são falsos, implementando as interfaces de
  `api/src/repositories/`.
- Não importam `api/src/services/container.ts` (ele abre o Prisma) nem nada de `api/src/http/` a
  partir de `api/src/services/` (G6): erro esperado é `AppError` de `api/src/domain/errors.ts`.
- Sem `any` (G2): use os tipos do domínio (`api/src/domain/`) ou `unknown`.

Os testes de integração (`api/test/integration/`, `npm run test:integration`) precisam de banco:
passam por G1 e G2, mas não rodam nos gates.

## O que os gates não verificam

- **O comportamento da API.** O contrato HTTP é a suíte caixa-preta (`blackbox/`), que roda contra
  uma API no ar: `cd blackbox && npm ci && API_URL=<API da cópia> npm test`.
- **O ambiente rodando:** subida, portas, isolamento entre cópias (`./balcao up`, `status`, `down`).
- **O front no navegador** (telas, fluxo, visual).
- **Configs de ferramentas fora dos `tsconfig`** (`web/vite.config.ts`, `api/vitest*.mts`): passam
  pelo lint (G2), não pelo `tsc` (G1).
- **O código do próprio harness** (`scripts/`, arquivos da raiz): não está no escopo das regras.
- **Endereço montado em tempo de execução** (ex.: `'local' + 'host'`) escapa da G11: a regra lê o
  código, não o executa.
- **Arquivo de declaração (`.d.ts`) do próprio código:** os `tsconfig` vêm do repositório base com
  `skipLibCheck: true`, que pula todo `.d.ts`; um erro de tipo dentro de um `.d.ts` não aparece na G1.
- **O conteúdo exato do commit:** o hook roda os gates sobre os arquivos em disco. Um arquivo
  corrigido só no disco, sem novo `git add`, passa; um arquivo quebrado fora do commit o bloqueia.
  Numa worktree que ainda não rodou `./balcao up`, o hook recusa o commit (ferramentas não instaladas).

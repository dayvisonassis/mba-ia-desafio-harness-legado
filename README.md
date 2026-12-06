# Balcão

Central de chamados. Clientes abrem chamados, uma IA faz a triagem (categoria e prioridade) em
segundo plano, atendentes assumem, respondem e resolvem, e o admin acompanha as estatísticas.

- `api/`: API em Express + Prisma (Postgres) e o worker de triagem, um processo separado.
- `web/`: front em React + Vite.
- `blackbox/`: testes caixa-preta da API, o contrato HTTP.
- `kit-gates/`: kit que prova os gates.

Este repositório tem um **harness** para que pessoas e agentes trabalhem em várias cópias ao mesmo
tempo (uma por worktree): um comando sobe e derruba cada cópia, isolada das outras; um comando de
gates barra os desvios de arquitetura; um hook roda os gates antes de cada commit; e o
[AGENTS.md](AGENTS.md) é a porta de entrada dos agentes.

## Como rodar

**Pré-requisitos:** Linux ou macOS (no Windows, use o WSL), Git, Docker com Compose e Node.js LTS
(22.13 ou mais novo; testado no 24 e no 26). Nada mais: o resto roda em container ou é instalado
pelo próprio comando.

```bash
./balcao up       # sobe tudo desta cópia (pode repetir sem derrubar)
./balcao status   # mostra portas, processos e saúde desta cópia
./balcao down     # derruba só o que a subida desta cópia iniciou
./balcao gates    # roda os gates (G1 a G12)
```

O `./balcao up`, a partir de um clone limpo e sem nenhum outro passo:

1. escolhe portas livres para a API, o front e o Postgres desta cópia (faixa 20000–29999, nunca a
   3000) e as reaproveita nas próximas subidas;
2. gera `api/.env` e `web/.env` com esses endereços (IA em modo `fake`, sem chave);
3. instala as dependências com `npm ci` (só quando o lockfile mudou);
4. sobe um Postgres só desta cópia (projeto do Docker Compose próprio, com volume próprio);
5. roda `prisma generate`, as migrations e a seed (idempotente: pode rodar de novo);
6. sobe a API, o worker e o front em segundo plano e espera responderem;
7. ativa o hook de pre-commit (`git config core.hooksPath .githooks`).

No fim, informa os endereços desta cópia:

```
Balcão no ar — cópia "copia-a" (21 s)
  Front:   http://localhost:28352
  API:     http://localhost:28351   (saúde: http://localhost:28351/api/health)
  Banco:   postgresql://balcao:balcao@127.0.0.1:28353/balcao   (Postgres do projeto docker balcao-copia-a-5c84c417)
  Anexos:  /home/voce/copia-a/.balcao/uploads
  Worker:  rodando (grupo 14232), IA em modo fake
  Logs:    /home/voce/copia-a/.balcao/logs
  Hook:    ativo (git config core.hooksPath .githooks)
Derrubar esta cópia: ./balcao down
```

Para uma segunda cópia ao mesmo tempo, crie uma worktree e suba nela; ela recebe outras portas,
outro banco e outra pasta de anexos:

```bash
git worktree add ../copia-b
cd ../copia-b && ./balcao up
```

`./balcao down` encerra o grupo de processos de cada serviço desta cópia (npm, tsx, node, vite),
remove o Postgres dela (os dados ficam no volume para a próxima subida) e confere que as portas
ficaram livres. `./balcao down --apagar-dados` apaga também o banco e os anexos desta cópia. Se o
arquivo `balcao` não estiver executável (ex.: cópia sem o git), use `bash balcao up`.

**IA:** o modo padrão é `fake`, que classifica por palavras-chave e não precisa de chave. Para usar
a OpenAI, rode `AI_MODE=openai OPENAI_API_KEY=<sua chave> ./balcao up` (o `api/.env` guarda a
escolha nas próximas subidas).

**Testes:**

```bash
cd api && npm test                                        # unitários, sem banco
cd blackbox && npm ci && API_URL=<API da cópia> npm test  # caixa-preta, com a cópia no ar
```

Os testes de integração (`cd api && npm run test:integration`) usam o banco `balcao_test` do
Postgres da cópia, que precisa ser criado e migrado antes (`DATABASE_URL_TEST` no `api/.env`).

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

## Gates

`./balcao gates` roda todas as verificações, mesmo quando uma falha, e termina com uma linha por
violação: `<ID> <arquivo>` (ex.: `G4 api/src/http/routes/stats.ts`) ou, para dependência sem uso,
`G10 <package.json> <dependência>`. Sai com código diferente de zero se qualquer regra falhar ou
se alguma ferramenta não rodar. `./balcao gates --only G1,G2` roda só as regras pedidas. O detalhe
de cada regra, e como corrigir sem esconder, está no [GATES.md](GATES.md).

| ID | Regra | Ferramenta |
|---|---|---|
| G1 | Zero erro de tipo em `api/` e `web/` | `tsc --noEmit` |
| G2 | Lint sem erro e sem warning (variável e import sem uso, `any` explícito, comentário de supressão) | ESLint + typescript-eslint, `--max-warnings 0` |
| G3 | Testes unitários da API (`api/src/**/*.test.ts`) rodam e passam; teste pulado conta como falha | Vitest (relatório JSON) |
| G4 | Nada em `api/src/http/` importa `@prisma/client` nem `api/src/repositories/` | dependency-cruiser |
| G5 | `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/` | regra própria do ESLint (AST) |
| G6 | Nada em `api/src/services/` importa `express`, `multer` ou `api/src/http/`, nem só tipo | dependency-cruiser (`tsPreCompilationDeps`) |
| G7 | `openai` só é importado em `api/src/integrations/` | dependency-cruiser |
| G8 | Nada em `web/` importa arquivos de `api/`, nem só tipo | dependency-cruiser (`tsPreCompilationDeps`) |
| G9 | Nenhum import circular em `api/src/` e `web/src/` | dependency-cruiser |
| G10 | Nenhum arquivo, export (inclusive de tipo) ou dependência sem uso em `api/` e `web/` | knip |
| G11 | **Própria:** nenhum endereço fixo (host, porta, pasta temporária) fora das pastas de configuração | regra própria do ESLint (AST) |
| G12 | **Própria:** em `api/src/`, `@prisma/client` só é importado em `api/src/repositories/` | dependency-cruiser |

As ferramentas ficam fixadas por versão no `package.json` e no `package-lock.json` da raiz (a
configuração fica em `eslint.config.mjs`, `.dependency-cruiser.cjs`, `api/knip.json` e
`web/knip.json`). Nenhum arquivo de `api/src/` ou `web/src/` é excluído das verificações; a única
exceção é a que a própria regra define (as pastas `config/` na G5 e na G11).

**Hook de pre-commit:** `.githooks/pre-commit` roda os gates (tipo e lint inclusive) sobre `api/`
e `web/` inteiros e recusa o commit quando falham. Fica ativo depois do `./balcao up`.

**Regras próprias e seus exemplos de violação.** A motivação de cada uma está no
[GATES.md](GATES.md#as-regras-próprias). Os exemplos ficam versionados no formato do kit, em
`kit-gates/violacoes/G11-*` e `kit-gates/violacoes/G12-*`. Para aplicar (com o `git status` limpo;
o kit planta a violação, roda os gates, confere a linha e desfaz):

```bash
bash kit-gates/verificar.sh . "./balcao gates" G11
bash kit-gates/verificar.sh . "./balcao gates" G12
```

Ou à mão, copiando o arquivo do exemplo para dentro do código:

```bash
cp kit-gates/violacoes/G11-a-url-fixa-no-front/arquivos/web/src/servidor-relatorios.ts.modelo web/src/servidor-relatorios.ts
./balcao gates    # falha com: G11 web/src/servidor-relatorios.ts
rm web/src/servidor-relatorios.ts

cp kit-gates/violacoes/G12-a-prisma-no-worker/arquivos/api/src/jobs/conta-triagens.ts.modelo api/src/jobs/conta-triagens.ts
./balcao gates    # falha com: G12 api/src/jobs/conta-triagens.ts
rm api/src/jobs/conta-triagens.ts
```

**Provas:** `bash kit-gates/verificar.sh . "./balcao gates"` roda o kit do desafio (G1 a G10) e os
exemplos das regras próprias; `bash kit-gates/variantes.sh . "./balcao gates"` roda 48 outras
formas de escrever as mesmas violações (import só de tipo, `export ... from`, `require`, `import()`
dinâmico, `process['env']`, desestruturação de `import.meta.env`, ciclo de três arquivos, ciclo só
de tipo, export de tipo sem uso, teste pulado, promessa sem `await` em teste, `.js` e `.jsx` nas
pastas do código...). Todas saem `barrada`.

## Decisões

**Como as cópias foram isoladas.** O Balcão tinha endereço fixo dos dois lados: Postgres na 5432,
API na 4000, front na 5173 com `strictPort`, CORS fixo em `http://localhost:5173`, a URL da API
repetida em três arquivos do front e anexos em `/tmp/balcao/uploads`. Agora:

- cada cópia é identificada pelo caminho absoluto e guarda o seu estado em `.balcao/` (ignorada
  pelo git): portas escolhidas, grupos de processos, logs e anexos;
- as portas são escolhidas livres (testadas por bind e por conexão, no Linux e no macOS), num bloco
  derivado do caminho da cópia, e reaproveitadas nas subidas seguintes;
- o banco é um Postgres por cópia: projeto do Docker Compose `balcao-<cópia>`, porta da cópia,
  volume próprio. Derrubar uma cópia não toca no banco da outra;
- o código lê tudo da configuração: `api/src/config/settings.ts` (porta, CORS, pasta de anexos,
  segredo do JWT, modo da IA, intervalo da triagem) e `web/src/config/env.ts` (URL da API). O
  `./balcao up` gera os `.env` da cópia, e o Vite lê a porta do `web/.env`;
- cada serviço roda no seu grupo de processos (o Node faz o `setsid` no `spawn` destacado), e o
  `down` encerra o grupo inteiro e confere as portas — matar só o PID do `npm` deixava os filhos
  vivos segurando a porta;
- a seed virou idempotente (usuário por e-mail, chamado de exemplo por título), então subir de novo
  não falha nem duplica;
- o `npm ci` substituiu o `npm install`, que reescrevia os `package-lock.json`.

**Como as violações que já existiam foram corrigidas.** Primeiro as regras, depois o código: os
gates acenderam cerca de 50 violações (G2, G4, G5, G6, G7, G8, G9, G10, G12) e a correção seguiu a saída
deles, com a caixa-preta como cinto de segurança (51 testes passando antes e depois):

- G4: as rotas passaram a falar só com serviços. `api/src/services/container.ts` monta os serviços
  com os repositórios; saúde, estatísticas, sugestão de resposta e triagem ganharam serviço e
  repositório próprios;
- G6: o erro de negócio virou `AppError` (`api/src/domain/errors.ts`), que o tratador de erros HTTP
  traduz; o serviço de anexos recebe o usuário e o arquivo, não mais o `Request` do Express;
- G5 e G12: o worker deixou de abrir o próprio `PrismaClient` com `process.env`; toda variável de
  ambiente é lida em `config/`;
- G7: a sugestão de resposta usa a integração de IA em vez de chamar a OpenAI na rota;
- G8: o front declara os próprios tipos do contrato em vez de importá-los de `api/`;
- G9: o ciclo entre `ticket-service` e `notification-service` foi quebrado (a notificação recebe a
  referência pronta);
- G2 e G10: `any` trocado por tipos do domínio ou `unknown`; código, exports e dependências sem uso
  removidos (`utils/legacy-sla.ts`, `lodash`, `axios`, `formatCurrency`...).

Nenhuma resposta da API mudou: rotas, corpos, status e códigos de erro são os mesmos.

**O que mudou na documentação para agentes.** O `CLAUDE.md` antigo mandava rodar comandos que não
existem (`npm run migrate`), citava pastas que não existem (`controllers/`, `store/`), pedia `any`
"para não travar", mandava usar `axios` (sem uso) e matar com `kill -9` quem estivesse na porta
(que pode ser outra cópia). Cada linha foi testada; o que era falso saiu, e o `CLAUDE.md` virou um
ponteiro para o [AGENTS.md](AGENTS.md): um índice de no máximo 60 linhas (subir, derrubar, gates,
contas, regras de camada) que aponta para o detalhe no [GATES.md](GATES.md). Cada erro de agente
neste trabalho virou uma mudança no harness, registrada no registro de incidentes.

## Registro de incidentes

[docs/incidentes.md](docs/incidentes.md): os erros reais de agentes durante este trabalho e a
mudança no harness (script, gate, hook ou documento) que impede cada um de se repetir.

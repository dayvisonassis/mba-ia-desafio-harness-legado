# AGENTS.md — Balcão

Porta de entrada para agentes; rode tudo da raiz da sua cópia (clone ou worktree). Detalhe:
`GATES.md` (gates), `README.md` (guia humano), `docs/incidentes.md` (erros de agentes e o que
mudou no harness), `ENUNCIADO.md` (requisitos).

## O projeto

Central de chamados. `api/`: Express + Prisma + Postgres, e o worker de triagem
(`api/src/jobs/triage-worker.ts`), processo separado da API. `web/`: React + Vite.
`blackbox/`: suíte caixa-preta, o contrato HTTP da API. `kit-gates/`: prova os gates.

## Subir, ver e derrubar

- `./balcao up` — sobe Postgres, API, worker e front **desta cópia**, com portas, banco e anexos
  só dela; migra, roda a seed e ativa o hook. Pode repetir sem derrubar. No fim informa os
  endereços da API e do front, o banco e a pasta de anexos.
- `./balcao status` — portas, processos e saúde desta cópia.
- `./balcao down` — encerra só o que a subida desta cópia iniciou e confere as portas
  (`--apagar-dados` apaga também o banco e os anexos dela).
- Estado e logs em `.balcao/` (criada pelo `up`). O `up` gera `api/.env` e `web/.env`: não edite.
  Nunca mate processo pela porta nem rode `docker compose` à mão: pode ser de outra cópia.
- Dependências: o `up` usa `npm ci`. Nunca `npm install`/`npm uninstall`: reescrevem o
  `package-lock.json`. Para remover uma, apague só as entradas dela no `package.json` e no
  `package-lock.json` e rode `./balcao up` (o `npm ci` recusa lockfile fora de sincronia).

## Gates

- `./balcao gates` roda G1 a G12 e termina com uma linha `<ID> <arquivo>` por violação;
  `./balcao gates --only G1,G2` roda só algumas. Regras e como corrigir: `GATES.md`.
- O hook `.githooks/pre-commit` roda os gates (tipo e lint inclusive) e recusa o commit se falharem.
- Mexeu na configuração de uma ferramenta de gate? Com `git status` limpo, rode
  `bash kit-gates/verificar.sh . "./balcao gates"` e `bash kit-gates/variantes.sh . "./balcao gates"`.

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

## Regras de camada (os gates barram)

- Rota (`api/src/http/`) fala só com serviço, pelas instâncias de `api/src/services/container.ts`;
  nunca com `api/src/repositories/` nem `@prisma/client` (G4). Prisma só em repositório (G12).
- `api/src/services/` não importa `express`, `multer` nem `api/src/http/`, nem só tipo (G6);
  erro de negócio é `AppError`, de `api/src/domain/errors.ts`.
- `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/` (G5); host,
  porta e pasta temporária fixos também só aí (G11).
- `openai` só em `api/src/integrations/` (G7). Nada em `web/` importa `api/`, nem só tipo (G8).
- Sem import circular (G9); sem arquivo, export ou dependência sem uso (G10); sem `any` e zero
  warning de lint (G2). Violação se corrige, não se esconde: nada de `eslint-disable`,
  `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` ou arquivo excluído das verificações.

## Testes

- Unitários: `api/src/**/*.test.ts`, sem banco: `npm test` dentro de `api/` (perfil no `GATES.md`).
- Caixa-preta, com a cópia no ar: `npm ci && API_URL=<API informada pelo up> npm test` em `blackbox/`.
- A IA roda em modo fake. Para simular falha da triagem, ponha `[falha-ia]` no título do chamado.

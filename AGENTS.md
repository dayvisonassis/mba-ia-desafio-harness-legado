# AGENTS.md — Balcão

Porta de entrada para agentes. Tudo aqui foi verificado; o detalhe está nos arquivos citados.

## O projeto

Central de chamados. `api/`: Express + Prisma + Postgres, e o worker de triagem
(`api/src/jobs/triage-worker.ts`), um processo separado da API. `web/`: React + Vite.
`blackbox/`: suíte caixa-preta, o contrato HTTP da API. `kit-gates/`: testa os gates.

## Subir (provisório, até existir o comando único)

Siga o `README.md`, com dois cuidados:
- instale com `npm ci`, nunca com `npm install` (ele reescreve os `package-lock.json`);
- migrations: `npx prisma migrate deploy` dentro de `api/` (não existe `npm run migrate`).

A seed ainda não é idempotente: rodá-la de novo no mesmo banco falha com "Unique constraint failed".

## Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

## Regras de camada (os gates que as barram estão em construção)

- `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/`.
- `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/`.
- `api/src/services/` não importa `express`, `multer` nem `api/src/http/`, nem só tipo.
- `openai` só em `api/src/integrations/`. Nada em `web/` importa `api/`, nem só tipo.
- Sem import circular; sem arquivo, export ou dependência sem uso.
- Sem `any` explícito, sem variável ou import sem uso, zero warning de lint.
- Violação se corrige, não se esconde: nada de `eslint-disable`, `@ts-ignore`,
  `@ts-expect-error`, `@ts-nocheck` ou arquivo excluído das verificações.

## Testes

- Unitários: `api/src/**/*.test.ts`, sem banco: `npm test` dentro de `api/`.
- Caixa-preta: com API e worker no ar, `npm ci && API_URL=<url da API> npm test` dentro de `blackbox/`.
- A IA roda em modo fake. Para simular falha da triagem, ponha `[falha-ia]` no título do chamado.

## Várias cópias

Nunca mate processo pela porta (`kill -9`): ele pode ser de outra cópia ou worktree.

## Onde está o detalhe

- `ENUNCIADO.md`: requisitos e critérios de aceite.
- `README.md`: guia para humanos.
- `docs/incidentes.md`: erros de agentes e a mudança no harness que cada um gerou.

# Registro de incidentes

Cada entrada é um erro real de um agente neste projeto e a mudança no harness (gate, hook,
script ou documento) que impede que ele se repita. O hash aponta para o commit dessa mudança
(`git show --stat <hash>`).

## 1. Derrubar pelo PID do npm deixou os filhos vivos segurando a porta

- Data: 2026-12-06
- Agente: Claude Code (Claude Opus 5.5), na subida de referência feita pelo README antigo
- O que aconteceu: para derrubar a API, o worker e o front, o agente encerrou o PID gravado de
  cada `npm run`. Só o `npm` morreu: a árvore é `npm` → `sh -c` → `node` (tsx, vite, esbuild), e
  os filhos continuaram vivos, com o Vite segurando a porta 5173 e o worker apontando para um banco
  já removido. Foi preciso achar os grupos pelo `ps` e encerrá-los à mão. Numa máquina com duas
  cópias, o caminho "natural" seguinte — matar quem está na porta, como o `CLAUDE.md` antigo
  mandava — derrubaria a outra cópia.
- Mudança no harness: o `./balcao` (`scripts/balcao.mjs`) sobe cada serviço com `spawn`
  destacado, em que o Node faz o `setsid` e o PID do filho é também o do grupo; o `./balcao down`
  encerra o **grupo inteiro** (`SIGTERM`, depois `SIGKILL`), só se o grupo for desta cópia
  (processo rodando da pasta dela, ou o mesmo líder pela hora de início), e confere que as portas
  da cópia ficaram livres, saindo com erro se não ficaram. O `AGENTS.md` manda derrubar só pelo
  `./balcao down` e nunca matar processo pela porta.
- Commit: `7e95fad`

## 2. Opção errada derrubou seis regras, e o gate não mostrava o motivo

- Data: 2026-12-06
- Agente: Claude Code (Claude Opus 5.5), ao montar os gates
- O que aconteceu: na configuração do dependency-cruiser, o agente pôs
  `moduleSystems: ['es6', 'cjs', 'tscjs']`; essa versão não conhece `tscjs`, e a ferramenta
  abortou antes de analisar qualquer arquivo. Com ela foram juntas G4, G6, G7, G8, G9 e G12. O
  orquestrador já contava a ferramenta quebrada como falha, mas a mensagem era só "saída não é
  JSON" com uma linha vazia, porque ele lia apenas a saída padrão: o motivo estava no erro padrão
  e precisou ser caçado rodando a ferramenta à mão.
- Mudança no harness: a opção saiu do `.dependency-cruiser.cjs`; o orquestrador
  (`scripts/gates/run.mjs`) passou a mostrar o código de saída e o erro padrão de toda ferramenta
  que não rode e, como já fazia, lista `<ID> (a ferramenta não rodou; veja acima)` para cada regra
  dela, com saída diferente de zero — ferramenta quebrada nunca passa calada nem sem motivo. O `GATES.md` e o `AGENTS.md` mandam
  rodar o kit e as variantes a cada mudança na configuração de uma ferramenta de gate.
- Commit: `55f6882`

## 3. `npm uninstall` reescreveu o lockfile inteiro

- Data: 2026-12-06
- Agente: Claude Code (Claude Opus 5.5), na correção da G10 (dependência sem uso)
- O que aconteceu: para remover o `lodash` da API, o agente rodou `npm uninstall lodash` (npm 11 e,
  na segunda tentativa, npm 10). Além de tirar o pacote, o npm acrescentou `"peer": true` em 35
  entradas do `api/package-lock.json`: uma alteração acidental de metadados, que só apareceu no
  `git diff`. O próprio `GATES.md` escrito pelo agente ainda recomendava `npm uninstall`.
- Mudança no harness: o `AGENTS.md` proíbe `npm install`/`npm uninstall` e dá o procedimento:
  apagar só as entradas do pacote no `package.json` e no `package-lock.json` e rodar
  `./balcao up`, cujo `npm ci` recusa lockfile fora de sincronia (`0145cfb`); o `GATES.md` deixou
  de recomendar `npm uninstall` na correção da G10 (`ca2d550`). A remoção do `lodash` foi refeita
  assim: duas entradas a menos no lockfile e nenhuma outra linha mudada.
- Commit: `0145cfb` (e `ca2d550`)

#!/usr/bin/env node
// Ambiente do Balcão por cópia (clone ou worktree): sobe, derruba, mostra o estado e roda os gates.
//
//   ./balcao up                    sobe Postgres, API, worker e front desta cópia (pode repetir)
//   ./balcao down [--apagar-dados] derruba só o que a subida desta cópia iniciou
//   ./balcao status                mostra portas, processos e saúde desta cópia
//   ./balcao gates [--only G1,G2]  roda os gates (detalhe em GATES.md)
//
// Só usa módulos do próprio Node: precisa rodar num clone limpo, antes de qualquer npm ci.
// Funciona no Linux e no macOS (não depende de setsid, ss, lsof nem de sed GNU).

import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fs.realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))
const STATE_DIR = path.join(ROOT, '.balcao')
const STATE_FILE = path.join(STATE_DIR, 'estado.json')
const LOG_DIR = path.join(STATE_DIR, 'logs')
const UPLOAD_DIR = path.join(STATE_DIR, 'uploads')
const COMPOSE_FILE = path.join(ROOT, 'docker-compose.yml')

// Portas das cópias: blocos de 10 entre 20000 e 29999, abaixo das portas efêmeras do Linux
// (32768+) e do macOS (49152+). O bloco preferido vem do caminho da cópia, então cada cópia
// tende a cair sempre no mesmo bloco e duas cópias raramente disputam o mesmo.
const PORT_MIN = 20000
const PORT_BLOCKS = 1000
const FORBIDDEN_PORTS = new Set([3000]) // reservada para outro sistema da empresa

const DB = { user: 'balcao', password: 'balcao', name: 'balcao' }

const SERVICES = [
  { name: 'api', dir: 'api', script: 'dev' },
  { name: 'worker', dir: 'api', script: 'worker' },
  { name: 'web', dir: 'web', script: 'dev' },
]

// Variáveis definidas pelos .env gerados. Saem do ambiente dos processos filhos: o Node
// (--env-file), o Prisma e o Vite dão preferência ao ambiente sobre o arquivo, e um PORT ou
// DATABASE_URL exportado no terminal furaria o isolamento da cópia. NODE_ENV=production
// faria o npm ci pular as devDependencies.
const MANAGED_ENV = [
  'DATABASE_URL',
  'DATABASE_URL_TEST',
  'PORT',
  'UPLOAD_DIR',
  'CORS_ORIGIN',
  'JWT_SECRET',
  'AI_MODE',
  'OPENAI_API_KEY',
  'TRIAGE_INTERVAL_MS',
  'VITE_API_URL',
  'WEB_PORT',
  'NODE_ENV',
]

// ---------------------------------------------------------------- saída

const say = (msg = '') => console.log(msg)
const step = (msg) => console.log(`==> ${msg}`)
const warn = (msg) => console.log(`AVISO: ${msg}`)

class Falha extends Error {}

function tail(file, lines = 25) {
  try {
    const text = fs.readFileSync(file, 'utf8').trimEnd().split('\n')
    return text.slice(-lines).join('\n')
  } catch {
    return '(log vazio)'
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------- identidade e estado

function identity() {
  const hash = crypto.createHash('sha1').update(ROOT).digest('hex')
  const base =
    path
      .basename(ROOT)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'copia'
  return {
    name: path.basename(ROOT),
    project: `balcao-${base}-${hash.slice(0, 8)}`,
    block: parseInt(hash.slice(8, 16), 16) % PORT_BLOCKS,
  }
}

function loadState() {
  let state = {}
  try {
    state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
  } catch {
    state = {}
  }
  // Pasta copiada de outra cópia (cp -r): os PIDs e as portas gravados são da outra, não daqui.
  if (state.root !== ROOT) return { root: ROOT }
  return state
}

function saveState(state) {
  fs.mkdirSync(STATE_DIR, { recursive: true })
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n')
}

function cleanEnv(extra = {}) {
  const env = { ...process.env }
  for (const key of MANAGED_ENV) delete env[key]
  return { ...env, ...extra }
}

// ---------------------------------------------------------------- pré-requisitos

// As ferramentas fixadas nos lockfiles pedem Node 22.13+ (ESLint 10, Vite 8, Vitest 5); o
// dependency-cruiser não declara suporte às versões ímpares (23, 25), que não são LTS.
function checkNode() {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 13)) {
    throw new Falha(`o Balcão precisa do Node.js LTS 22.13 ou mais novo (este é o ${process.versions.node})`)
  }
  if (major % 2 === 1) warn(`Node.js ${process.versions.node} não é LTS; o Balcão foi testado no 24 e no 26`)
}

function detectCompose() {
  const plugin = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' })
  if (plugin.status === 0) return ['docker', 'compose']
  const legacy = spawnSync('docker-compose', ['version'], { encoding: 'utf8' })
  if (legacy.status === 0) return ['docker-compose']
  throw new Falha('Docker Compose não encontrado (nem "docker compose" nem "docker-compose")')
}

function checkDocker() {
  const r = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8' })
  if (r.error) throw new Falha('Docker não encontrado no PATH')
  if (r.status !== 0) throw new Falha(`o Docker não responde: ${(r.stderr || '').trim().split('\n')[0]}`)
}

// ---------------------------------------------------------------- portas

function tryBind(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.unref()
    server.once('error', (err) => resolve(err.code === 'EADDRINUSE' || err.code === 'EACCES' ? 'busy' : 'n/a'))
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve('free')))
  })
}

function tryConnect(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
    const done = (result) => {
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(500, () => done('n/a'))
    socket.once('connect', () => done('busy'))
    socket.once('error', () => done('free'))
  })
}

// Livre só se ninguém escuta em nenhum endereço local: testa bind (IPv4, IPv6, loopback) e
// conexão (o bind sozinho não vê tudo no macOS, onde SO_REUSEADDR deixa sobrepor endereços).
async function portFree(port) {
  if (FORBIDDEN_PORTS.has(port)) return false
  for (const host of ['0.0.0.0', '::', '127.0.0.1']) {
    if ((await tryBind(port, host)) === 'busy') return false
  }
  for (const host of ['127.0.0.1', '::1']) {
    if ((await tryConnect(port, host)) === 'busy') return false
  }
  return true
}

async function allocatePorts(block) {
  for (let i = 0; i < PORT_BLOCKS; i++) {
    const base = PORT_MIN + ((block + i) % PORT_BLOCKS) * 10
    const ports = { api: base + 1, web: base + 2, db: base + 3 }
    if ((await portFree(ports.api)) && (await portFree(ports.web)) && (await portFree(ports.db))) return ports
  }
  throw new Falha(`nenhum bloco de portas livre entre ${PORT_MIN} e ${PORT_MIN + PORT_BLOCKS * 10 - 1}`)
}

async function choosePorts(state, compose, id) {
  const saved = state.ports
  if (saved && saved.api && saved.web && saved.db) {
    const dbIsOurs = publishedDbPort(compose, id, saved.db) === saved.db
    const apiOk = await portFree(saved.api)
    const webOk = await portFree(saved.web)
    const dbOk = dbIsOurs || (await portFree(saved.db))
    if (apiOk && webOk && dbOk) return saved
    const busy = [!apiOk && saved.api, !webOk && saved.web, !dbOk && saved.db].filter(Boolean)
    warn(`porta(s) ${busy.join(', ')} desta cópia ocupada(s) por outro processo; escolhendo outras`)
  }
  return allocatePorts(id.block)
}

// ---------------------------------------------------------------- processos

function psList() {
  const r = spawnSync('ps', ['-A', '-ww', '-o', 'pid=,pgid=,stat=,command='], { encoding: 'utf8' })
  if (r.status !== 0) throw new Falha(`não consegui listar os processos (ps): ${r.stderr}`)
  return r.stdout
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), pgid: Number(m[2]), stat: m[3], cmd: m[4] }))
    .filter((p) => !p.stat.startsWith('Z'))
}

function startTime(pid) {
  const r = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : ''
}

// O grupo é desta cópia se algum processo dele roda a partir da pasta da cópia ou se o líder
// ainda é o mesmo processo que a subida iniciou (mesmo PID e mesma hora de início).
function groupIsOurs(info, list) {
  const members = list.filter((p) => p.pgid === info.pgid)
  if (members.length === 0) return false
  if (members.some((p) => p.cmd.includes(ROOT + path.sep))) return true
  return members.some((p) => p.pid === info.pgid) && info.startedAt && startTime(info.pgid) === info.startedAt
}

function groupAlive(pgid) {
  return psList().some((p) => p.pgid === pgid)
}

function signalGroup(pgid, signal) {
  try {
    process.kill(-pgid, signal)
  } catch {
    // grupo já encerrado
  }
}

async function stopGroup(pgid) {
  signalGroup(pgid, 'SIGTERM')
  for (let i = 0; i < 50; i++) {
    if (!groupAlive(pgid)) return true
    await sleep(200)
  }
  signalGroup(pgid, 'SIGKILL')
  for (let i = 0; i < 25; i++) {
    if (!groupAlive(pgid)) return true
    await sleep(200)
  }
  return false
}

// Encerra o grupo de processos de cada serviço desta cópia: npm, sh, tsx, node, vite e esbuild.
// Matar só o PID do npm deixava os filhos vivos, segurando as portas (docs/incidentes.md).
async function stopServices(state) {
  const list = psList()
  const stopped = []
  const stuck = []
  for (const [name, info] of Object.entries(state.services || {})) {
    if (!info || !info.pgid || !groupIsOurs(info, list)) continue
    if (await stopGroup(info.pgid)) stopped.push(name)
    else stuck.push(`${name} (grupo ${info.pgid})`)
  }
  state.services = {}
  saveState(state)
  if (stuck.length) throw new Falha(`não consegui encerrar: ${stuck.join(', ')}`)
  return stopped
}

// spawn com detached: o Node chama setsid no filho, então o PID do filho é também o do grupo,
// e o kill(-grupo) alcança toda a árvore. Funciona igual no Linux e no macOS.
function startService(svc) {
  const logFile = path.join(LOG_DIR, `${svc.name}.log`)
  const fd = fs.openSync(logFile, 'w')
  const child = spawn('npm', ['run', svc.script], {
    cwd: path.join(ROOT, svc.dir),
    detached: true,
    stdio: ['ignore', fd, fd],
    env: cleanEnv(),
  })
  fs.closeSync(fd)
  child.on('error', (err) => fs.appendFileSync(logFile, `\nfalha ao iniciar: ${err.message}\n`))
  child.unref()
  return { pid: child.pid, pgid: child.pid, startedAt: startTime(child.pid), log: logFile }
}

// ---------------------------------------------------------------- comandos externos

function runSync(cmd, args, { cwd = ROOT, logFile, env = cleanEnv() } = {}) {
  const fd = logFile ? fs.openSync(logFile, 'a') : 'ignore'
  if (logFile) fs.writeSync(fd, `\n$ ${[cmd, ...args].join(' ')}   (em ${path.relative(ROOT, cwd) || '.'})\n`)
  const r = spawnSync(cmd, args, { cwd, env, stdio: ['ignore', fd, fd] })
  if (logFile) fs.closeSync(fd)
  return r.error ? 127 : r.status
}

function runAsync(cmd, args, { cwd, logFile, env = cleanEnv() }) {
  return new Promise((resolve) => {
    const fd = fs.openSync(logFile, 'a')
    fs.writeSync(fd, `\n$ ${[cmd, ...args].join(' ')}   (em ${path.relative(ROOT, cwd) || '.'})\n`)
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', fd, fd] })
    fs.closeSync(fd)
    child.on('error', () => resolve(127))
    child.on('close', (code) => resolve(code ?? 1))
  })
}

function composeArgs(compose, id, dbPort, args) {
  return {
    cmd: compose[0],
    args: [...compose.slice(1), '-f', COMPOSE_FILE, '-p', id.project, ...args],
    env: cleanEnv({ BALCAO_DB_PORT: String(dbPort || 5432) }),
  }
}

function publishedDbPort(compose, id, dbPort) {
  const c = composeArgs(compose, id, dbPort, ['port', 'db', '5432'])
  const r = spawnSync(c.cmd, c.args, { cwd: ROOT, env: c.env, encoding: 'utf8' })
  if (r.status !== 0) return null
  const m = r.stdout.trim().match(/:(\d+)\s*$/m)
  return m ? Number(m[1]) : null
}

// ---------------------------------------------------------------- etapas da subida

function readEnvFile(file) {
  const values = {}
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
      if (m) values[m[1]] = m[2]
    }
  } catch {
    // sem arquivo anterior
  }
  return values
}

function writeEnvFiles(ports) {
  const apiEnv = path.join(ROOT, 'api', '.env')
  const before = readEnvFile(apiEnv)
  // Escolhas do desenvolvedor sobrevivem à regeração: ambiente > api/.env anterior > padrão.
  const keep = (key, fallback) => process.env[key] ?? before[key] ?? fallback
  const dbUrl = (name) => `postgresql://${DB.user}:${DB.password}@127.0.0.1:${ports.db}/${name}`
  const header = [
    '# Gerado por ./balcao up para esta cópia. Não edite à mão: rode ./balcao up de novo.',
    '# Portas, banco e pasta de anexos são exclusivos desta cópia.',
  ]
  const api = {
    DATABASE_URL: dbUrl(DB.name),
    DATABASE_URL_TEST: dbUrl(`${DB.name}_test`),
    JWT_SECRET: keep('JWT_SECRET', 'dev-secret'),
    AI_MODE: keep('AI_MODE', 'fake'),
    OPENAI_API_KEY: keep('OPENAI_API_KEY', ''),
    UPLOAD_DIR: UPLOAD_DIR,
    PORT: String(ports.api),
    CORS_ORIGIN: `http://localhost:${ports.web}`,
    TRIAGE_INTERVAL_MS: keep('TRIAGE_INTERVAL_MS', '2000'),
  }
  const web = {
    VITE_API_URL: `http://localhost:${ports.api}`,
    WEB_PORT: String(ports.web),
  }
  const render = (values) => [...header, ...Object.entries(values).map(([k, v]) => `${k}=${v}`)].join('\n') + '\n'
  fs.writeFileSync(apiEnv, render(api))
  fs.writeFileSync(path.join(ROOT, 'web', '.env'), render(web))
  return api
}

function packageDirs() {
  return ['.', 'api', 'web'].filter((dir) => fs.existsSync(path.join(ROOT, dir, 'package-lock.json')))
}

function depsStamp(dir) {
  const lock = fs.readFileSync(path.join(ROOT, dir, 'package-lock.json'))
  return crypto
    .createHash('sha1')
    .update(lock)
    .update(`${process.platform}-${process.arch}-${process.versions.modules}`)
    .digest('hex')
}

const stampFile = (dir) => path.join(ROOT, dir, 'node_modules', '.balcao-stamp')

function depsUpToDate(dir) {
  try {
    return fs.readFileSync(stampFile(dir), 'utf8').trim() === depsStamp(dir)
  } catch {
    return false
  }
}

// npm ci, nunca npm install: respeita o package-lock.json como está (o npm install reescreve
// metadados do lockfile e suja o git status). Só roda quando o lockfile mudou desde a última vez.
async function ensureDeps() {
  fs.mkdirSync(LOG_DIR, { recursive: true })
  const pending = packageDirs().filter((dir) => !depsUpToDate(dir))
  if (pending.length === 0) {
    step('dependências em dia (npm ci não precisou rodar)')
    return
  }
  const label = (dir) => (dir === '.' ? 'raiz' : dir)
  step(`instalando dependências com npm ci: ${pending.map(label).join(', ')}`)
  const results = await Promise.all(
    pending.map((dir) =>
      runAsync('npm', ['ci', '--no-audit', '--no-fund', '--include=dev'], {
        cwd: path.join(ROOT, dir),
        logFile: path.join(LOG_DIR, `npm-${label(dir)}.log`),
      }),
    ),
  )
  const failed = pending.filter((_, i) => results[i] !== 0)
  if (failed.length) {
    const logs = failed.map((dir) => path.join(LOG_DIR, `npm-${label(dir)}.log`))
    throw new Falha(`npm ci falhou em ${failed.map(label).join(', ')}:\n${logs.map((l) => `--- ${l}\n${tail(l)}`).join('\n')}`)
  }
  for (const dir of pending) fs.writeFileSync(stampFile(dir), depsStamp(dir) + '\n')
}

async function startDb(compose, id, ports) {
  step(`subindo o Postgres desta cópia (projeto docker ${id.project}, porta ${ports.db})`)
  const logFile = path.join(LOG_DIR, 'setup.log')
  const c = composeArgs(compose, id, ports.db, ['up', '-d', 'db'])
  if (runSync(c.cmd, c.args, { logFile, env: c.env }) !== 0) {
    throw new Falha(`docker compose up falhou:\n${tail(logFile)}`)
  }
  const ready = composeArgs(compose, id, ports.db, [
    'exec',
    '-T',
    'db',
    'pg_isready',
    '-h',
    '127.0.0.1',
    '-p',
    '5432',
    '-U',
    DB.user,
    '-d',
    DB.name,
  ])
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    const r = spawnSync(ready.cmd, ready.args, { cwd: ROOT, env: ready.env, encoding: 'utf8' })
    if (r.status === 0 && (await tryConnect(ports.db, '127.0.0.1')) === 'busy') return
    await sleep(1000)
  }
  throw new Falha(`o Postgres não ficou pronto em 90 s. Veja: docker compose -p ${id.project} logs db`)
}

async function prismaSetup() {
  const apiDir = path.join(ROOT, 'api')
  const prisma = path.join(apiDir, 'node_modules', '.bin', 'prisma')
  const logFile = path.join(LOG_DIR, 'setup.log')
  step('Prisma: generate, migrate deploy e seed')
  if (runSync(prisma, ['generate'], { cwd: apiDir, logFile }) !== 0) {
    throw new Falha(`prisma generate falhou:\n${tail(logFile)}`)
  }
  let migrated = false
  for (let attempt = 1; attempt <= 5 && !migrated; attempt++) {
    migrated = runSync(prisma, ['migrate', 'deploy'], { cwd: apiDir, logFile }) === 0
    if (!migrated) await sleep(2000)
  }
  if (!migrated) throw new Falha(`prisma migrate deploy falhou:\n${tail(logFile)}`)
  if (runSync('npm', ['run', 'seed'], { cwd: apiDir, logFile }) !== 0) {
    throw new Falha(`a seed falhou:\n${tail(logFile)}`)
  }
}

async function httpOk(port, pathname, check) {
  for (const host of ['127.0.0.1', '[::1]']) {
    try {
      const res = await fetch(`http://${host}:${port}${pathname}`, { signal: AbortSignal.timeout(2000) })
      if (res.ok && (!check || check(await res.text()))) return true
    } catch {
      // ainda subindo
    }
  }
  return false
}

const apiHealthy = (ports) =>
  httpOk(ports.api, '/api/health', (body) => {
    try {
      return JSON.parse(body).status === 'ok'
    } catch {
      return false
    }
  })

async function waitServices(state) {
  const { ports, services } = state
  const deadline = Date.now() + 180_000
  let api = false
  let web = false
  while (Date.now() < deadline) {
    for (const [name, info] of Object.entries(services)) {
      if (!groupAlive(info.pgid)) {
        throw new Falha(`o serviço ${name} caiu durante a subida. Últimas linhas de ${info.log}:\n${tail(info.log)}`)
      }
    }
    api = api || (await apiHealthy(ports))
    web = web || (await httpOk(ports.web, '/'))
    if (api && web) return
    await sleep(500)
  }
  const late = [!api && `API (${services.api.log})`, !web && `front (${services.web.log})`].filter(Boolean)
  throw new Falha(`não responderam em 180 s: ${late.join(', ')}`)
}

function activateHook() {
  if (!fs.existsSync(path.join(ROOT, '.githooks', 'pre-commit'))) return 'sem hook versionado'
  const r = spawnSync('git', ['-C', ROOT, 'config', 'core.hooksPath', '.githooks'], { encoding: 'utf8' })
  return r.status === 0 ? 'ativo (git config core.hooksPath .githooks)' : `não ativado: ${(r.stderr || '').trim()}`
}

// ---------------------------------------------------------------- comandos

async function up() {
  const started = Date.now()
  checkNode()
  checkDocker()
  const compose = detectCompose()
  const id = identity()
  fs.mkdirSync(LOG_DIR, { recursive: true })
  fs.mkdirSync(UPLOAD_DIR, { recursive: true })
  fs.writeFileSync(path.join(LOG_DIR, 'setup.log'), `subida iniciada em ${new Date().toISOString()}\n`)

  say(`Balcão — subindo a cópia "${id.name}" (${ROOT})`)
  const state = loadState()
  const restarted = await stopServices(state)
  if (restarted.length) step(`serviços desta cópia que estavam no ar serão reiniciados: ${restarted.join(', ')}`)

  state.ports = await choosePorts(state, compose, id)
  state.project = id.project
  saveState(state)
  step(`portas desta cópia: API ${state.ports.api}, front ${state.ports.web}, Postgres ${state.ports.db}`)

  writeEnvFiles(state.ports)
  step('api/.env e web/.env gerados para esta cópia')

  await ensureDeps()
  await startDb(compose, id, state.ports)
  await prismaSetup()

  step('iniciando API, worker e front em segundo plano')
  state.services = {}
  for (const svc of SERVICES) {
    state.services[svc.name] = startService(svc)
    saveState(state)
  }
  await waitServices(state)
  const hook = activateHook()

  const { api, web, db } = state.ports
  say()
  say(`Balcão no ar — cópia "${id.name}" (${Math.round((Date.now() - started) / 1000)} s)`)
  say(`  Front:   http://localhost:${web}`)
  say(`  API:     http://localhost:${api}   (saúde: http://localhost:${api}/api/health)`)
  say(`  Banco:   postgresql://${DB.user}:${DB.password}@127.0.0.1:${db}/${DB.name}   (Postgres do projeto docker ${id.project})`)
  say(`  Anexos:  ${UPLOAD_DIR}`)
  say(`  Worker:  rodando (grupo ${state.services.worker.pgid}), IA em modo ${readEnvFile(path.join(ROOT, 'api', '.env')).AI_MODE}`)
  say(`  Logs:    ${LOG_DIR}`)
  say(`  Hook:    ${hook}`)
  say('Derrubar esta cópia: ./balcao down')
  return 0
}

async function down(args) {
  const wipe = args.includes('--apagar-dados')
  const id = identity()
  const state = loadState()
  say(`Balcão — derrubando a cópia "${id.name}" (${ROOT})`)

  const stopped = await stopServices(state)
  step(stopped.length ? `processos encerrados (grupo inteiro): ${stopped.join(', ')}` : 'nenhum processo desta cópia no ar')

  const ports = state.ports
  try {
    checkDocker()
    const compose = detectCompose()
    const c = composeArgs(compose, id, ports && ports.db, wipe ? ['down', '-v'] : ['down'])
    if (runSync(c.cmd, c.args, { logFile: path.join(STATE_DIR, 'down.log'), env: c.env }) !== 0) {
      throw new Falha(`docker compose down falhou; veja ${path.join(STATE_DIR, 'down.log')}`)
    }
    step(`Postgres desta cópia removido (projeto docker ${id.project}${wipe ? ', dados apagados' : ', dados preservados no volume'})`)
  } catch (err) {
    if (err instanceof Falha) throw err
    throw new Falha(String(err))
  }
  if (wipe) {
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true })
    step('anexos desta cópia apagados')
  }

  if (!ports) {
    say('Cópia derrubada.')
    return 0
  }
  let busy = []
  for (let i = 0; i < 30; i++) {
    busy = []
    for (const [name, port] of Object.entries(ports)) {
      if (!(await portFree(port))) busy.push(`${name} ${port}`)
    }
    if (busy.length === 0) break
    await sleep(500)
  }
  if (busy.length) {
    say(`ERRO: porta(s) desta cópia ainda ocupada(s): ${busy.join(', ')}`)
    return 1
  }
  say(`Cópia derrubada. Portas ${ports.api}, ${ports.web} e ${ports.db} livres.`)
  return 0
}

async function status() {
  const id = identity()
  const state = loadState()
  say(`Cópia "${id.name}" (${ROOT})`)
  if (!state.ports) {
    say('  nunca subiu aqui (rode ./balcao up)')
    return 0
  }
  const list = psList()
  const { api, web, db } = state.ports
  say(`  Portas: API ${api}, front ${web}, Postgres ${db} (projeto docker ${id.project})`)
  for (const svc of SERVICES) {
    const info = (state.services || {})[svc.name]
    const alive = info && groupIsOurs(info, list)
    say(`  ${svc.name.padEnd(7)} ${alive ? `no ar (grupo ${info.pgid})` : 'parado'}`)
  }
  say(`  saúde da API: ${(await apiHealthy(state.ports)) ? 'ok' : 'não responde'} (http://localhost:${api}/api/health)`)
  say(`  front:        ${(await httpOk(web, '/')) ? 'ok' : 'não responde'} (http://localhost:${web})`)
  say(`  Postgres:     ${(await tryConnect(db, '127.0.0.1')) === 'busy' ? 'aceitando conexões' : 'fora'}`)
  say(`  Anexos:       ${UPLOAD_DIR}`)
  return 0
}

async function gates(args) {
  checkNode()
  const runner = path.join(ROOT, 'scripts', 'gates', 'run.mjs')
  if (!fs.existsSync(runner)) throw new Falha('os gates ainda não existem nesta cópia (scripts/gates/run.mjs)')
  await ensureDeps()
  const r = spawnSync(process.execPath, [runner, ...args], { cwd: ROOT, stdio: 'inherit', env: cleanEnv() })
  return r.status ?? 1
}

function usage() {
  say('Uso: ./balcao <comando>')
  say('  up                    sobe Postgres, API, worker e front desta cópia (pode repetir)')
  say('  down [--apagar-dados] derruba só o que a subida desta cópia iniciou')
  say('  status                mostra portas, processos e saúde desta cópia')
  say('  gates [--only G1,G2]  roda os gates (detalhe em GATES.md)')
}

const commands = { up, down, status, gates }
const [name, ...args] = process.argv.slice(2)
if (!commands[name]) {
  usage()
  process.exit(name ? 2 : 0)
}
try {
  process.exitCode = await commands[name](args)
} catch (err) {
  console.error(`\nERRO: ${err instanceof Falha ? err.message : err.stack || err}`)
  process.exitCode = 1
}

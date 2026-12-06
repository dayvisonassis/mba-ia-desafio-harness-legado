#!/usr/bin/env node
// Gates do Balcão. Roda TODAS as verificações, sem parar na primeira falha, e termina com a lista
// de violações, uma por linha:
//   <ID> <arquivo>                        ex.: G4 api/src/http/routes/stats.ts
//   G10 <package.json> <dependência>      dependência declarada sem uso
// Sai com 1 se houver violação ou se alguma ferramenta não rodar; 0 se tudo passar.
//
//   ./balcao gates [--only G1,G2]     (o ./balcao garante as dependências antes)
//   node scripts/gates/run.mjs [--only G1,G2]
//
// Regras, ferramentas e como corrigir sem esconder: GATES.md.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fs.realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'))
const ALL_IDS = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10', 'G11', 'G12']

// Mensagens do ESLint que pertencem a outras regras; o resto do lint é G2.
const ESLINT_RULE_IDS = { 'balcao/env-fora-da-config': 'G5', 'balcao/endereco-fixo': 'G11' }
const KNIP_SYMBOL_TYPES = ['exports', 'types', 'nsExports', 'nsTypes', 'enumMembers', 'duplicates']
const KNIP_DEPENDENCY_TYPES = ['dependencies', 'devDependencies', 'optionalPeerDependencies']

class ToolError extends Error {}

// ------------------------------------------------------------------ utilidades

function toolBin(pkgDir, pkg, name = pkg) {
  const dir = path.join(ROOT, pkgDir, 'node_modules', pkg)
  let meta
  try {
    meta = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  } catch {
    const where = pkgDir === '.' ? 'raiz' : pkgDir
    throw new ToolError(`${pkg} não está instalado (${where}/node_modules). Rode ./balcao up ou npm ci em ${where}.`)
  }
  const rel = typeof meta.bin === 'string' ? meta.bin : meta.bin[name]
  return path.join(dir, rel)
}

function run(args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('error', (err) => resolve({ code: 127, stdout, stderr: stderr + err.message }))
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
  })
}

const toPosix = (p) => p.split(path.sep).join('/')
const rel = (base, file) => toPosix(path.relative(ROOT, path.resolve(base, file)))

function lastLines(text, n = 15) {
  return text.trim().split('\n').slice(-n).join('\n')
}

function parseJson(r, tool) {
  const text = r.stdout
  const start = text.indexOf(text.trimStart()[0] === '[' ? '[' : '{')
  try {
    return JSON.parse(text.slice(Math.max(start, 0)))
  } catch {
    throw new ToolError(`${tool} não devolveu JSON (código ${r.code}):\n${lastLines(r.stderr + '\n' + text)}`)
  }
}

// ------------------------------------------------------------------ G1: tipos

async function gateTypes() {
  const results = await Promise.all(
    ['api', 'web'].map(async (pkg) => {
      const tsc = toolBin(pkg, 'typescript', 'tsc')
      const r = await run([tsc, '--noEmit', '--pretty', 'false', '-p', `${pkg}/tsconfig.json`], ROOT)
      const found = []
      for (const line of r.stdout.split('\n')) {
        const withFile = line.match(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/)
        const global = line.match(/^error (TS\d+): (.*)$/)
        if (withFile) {
          found.push({ id: 'G1', file: rel(ROOT, withFile[1]), detail: `${withFile[2]}:${withFile[3]} ${withFile[4]} ${withFile[5]}` })
        } else if (global) {
          found.push({ id: 'G1', file: `${pkg}/tsconfig.json`, detail: `${global[1]} ${global[2]}` })
        }
      }
      if (r.code !== 0 && found.length === 0) {
        throw new ToolError(`tsc (${pkg}) saiu com código ${r.code}:\n${lastLines(r.stdout + r.stderr)}`)
      }
      return found
    }),
  )
  return results.flat()
}

// ------------------------------------------------------------------ G2, G5, G11: ESLint

async function gateLint() {
  const eslint = toolBin('.', 'eslint')
  const r = await run([eslint, '--format', 'json', '--max-warnings', '0', 'api', 'web'], ROOT)
  if (r.code === 2 || !r.stdout.trim()) {
    throw new ToolError(`ESLint não rodou (código ${r.code}):\n${lastLines(r.stderr + r.stdout)}`)
  }
  const found = []
  for (const result of parseJson(r, 'ESLint')) {
    for (const m of result.messages) {
      found.push({
        id: ESLINT_RULE_IDS[m.ruleId] || 'G2',
        file: rel(ROOT, result.filePath),
        detail: `${m.line ?? 0}:${m.column ?? 0} ${m.message}${m.ruleId ? ` (${m.ruleId})` : ''}${m.severity === 1 ? ' [warning]' : ''}`,
      })
    }
  }
  if (r.code !== 0 && found.length === 0) {
    throw new ToolError(`ESLint saiu com código ${r.code} sem apontar arquivo:\n${lastLines(r.stderr + r.stdout)}`)
  }
  return found
}

// ------------------------------------------------------------------ G3: testes unitários

async function gateTests() {
  const vitest = toolBin('api', 'vitest')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'balcao-gates-'))
  const report = path.join(tmp, 'vitest.json')
  try {
    const apiDir = path.join(ROOT, 'api')
    // Dois repórteres: o JSON traz o resultado de cada arquivo; o padrão traz a origem dos erros
    // não tratados (promessa rejeitada sem await, throw/expect dentro de setTimeout), que o JSON
    // não registra — o vitest sai com 1 e o JSON diz que tudo passou.
    const r = await run([vitest, 'run', '--reporter=default', '--reporter=json', `--outputFile.json=${report}`], apiDir)
    if (!fs.existsSync(report)) {
      if (/No test files found/i.test(r.stdout + r.stderr)) {
        return [{ id: 'G3', file: 'api/src', detail: 'nenhum teste unitário encontrado em api/src/**/*.test.ts' }]
      }
      throw new ToolError(`vitest não gerou relatório (código ${r.code}):\n${lastLines(r.stdout + r.stderr)}`)
    }
    const data = JSON.parse(fs.readFileSync(report, 'utf8'))
    const found = []
    for (const file of data.testResults || []) {
      const assertions = file.assertionResults || []
      // Teste pulado (.skip, .todo, ou os outros quando há um .only) não "passa": não rodou.
      const skipped = assertions.filter((a) => ['skipped', 'pending', 'todo', 'disabled'].includes(a.status))
      if (skipped.length) {
        found.push({ id: 'G3', file: rel(apiDir, file.name), detail: `teste pulado: ${skipped.map((a) => a.title).join('; ')}` })
      }
      if (file.status === 'passed') continue
      const failed = assertions.filter((a) => a.status === 'failed').map((a) => a.title)
      const why = failed.length ? `falhou: ${failed.join('; ')}` : `não carregou: ${(file.message || '').split('\n')[0]}`
      found.push({ id: 'G3', file: rel(apiDir, file.name), detail: why })
    }
    const output = r.stdout + r.stderr
    for (const m of output.matchAll(/This error originated in "([^"]+)" test file/g)) {
      found.push({ id: 'G3', file: rel(apiDir, m[1]), detail: 'erro não tratado durante o teste (promessa sem await, throw ou expect em callback)' })
    }
    if (r.code !== 0 && found.length === 0) {
      // Último recurso: o arquivo de teste citado no rastro de um erro não tratado.
      const traced = [...output.matchAll(/❯ (src\/\S+\.test\.ts):\d+/g)].map((m) => m[1])
      for (const file of new Set(traced)) {
        found.push({ id: 'G3', file: rel(apiDir, file), detail: 'o vitest falhou com erro rastreado até este teste' })
      }
    }
    if (r.code !== 0 && found.length === 0) {
      throw new ToolError(`vitest saiu com código ${r.code} sem apontar arquivo:\n${lastLines(r.stdout + r.stderr)}`)
    }
    return found
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

// ------------------------------------------------------------------ G4, G6, G7, G8, G9, G12: dependências

async function gateDeps() {
  const depcruise = toolBin('.', 'dependency-cruiser', 'depcruise')
  const r = await run([depcruise, '--config', '.dependency-cruiser.cjs', '--output-type', 'json', 'api', 'web'], ROOT)
  const data = parseJson(r, 'dependency-cruiser')
  if (!data.summary) throw new ToolError(`dependency-cruiser sem resumo:\n${lastLines(r.stderr + r.stdout)}`)
  const found = []
  for (const v of data.summary.violations || []) {
    const id = (v.rule?.name || '').split('-')[0]
    if (!ALL_IDS.includes(id)) {
      found.push({ id: 'G9', file: v.from, detail: `regra desconhecida do dependency-cruiser: ${v.rule?.name}` })
      continue
    }
    if (v.cycle && v.cycle.length) {
      const members = [v.from, ...v.cycle.map((c) => (typeof c === 'string' ? c : c.name))]
      for (const file of members) {
        if (/^(api\/src|web\/src)\//.test(file)) found.push({ id, file, detail: `ciclo: ${members.join(' -> ')}` })
      }
    } else {
      found.push({ id, file: v.from, detail: `importa ${v.to}` })
    }
  }
  if (r.code !== 0 && found.length === 0) {
    throw new ToolError(`dependency-cruiser saiu com código ${r.code}:\n${lastLines(r.stderr + r.stdout)}`)
  }
  return found
}

// ------------------------------------------------------------------ G10: código morto

async function gateDeadCode() {
  const knip = toolBin('.', 'knip')
  const results = await Promise.all(
    ['api', 'web'].map(async (pkg) => {
      const dir = path.join(ROOT, pkg)
      const r = await run([knip, '--reporter', 'json', '--no-progress', '--no-exit-code'], dir)
      if (r.code !== 0 || !r.stdout.trim()) {
        throw new ToolError(`knip (${pkg}) não rodou (código ${r.code}):\n${lastLines(r.stderr + r.stdout)}`)
      }
      const data = parseJson(r, `knip (${pkg})`)
      const found = []
      for (const file of data.files || []) {
        found.push({ id: 'G10', file: rel(dir, file), detail: 'arquivo sem uso' })
      }
      for (const issue of data.issues || []) {
        const file = rel(dir, issue.file)
        if (issue.files && issue.files.length) found.push({ id: 'G10', file, detail: 'arquivo sem uso' })
        for (const type of KNIP_DEPENDENCY_TYPES) {
          for (const dep of issue[type] || []) {
            found.push({ id: 'G10', file, dep: dep.name, detail: `${type} sem uso: ${dep.name}` })
          }
        }
        for (const type of KNIP_SYMBOL_TYPES) {
          for (const sym of issue[type] || []) {
            const name = Array.isArray(sym) ? sym.map((s) => s.name).join(', ') : sym.name
            found.push({ id: 'G10', file, detail: `${type} sem uso: ${name}` })
          }
        }
      }
      // O knip não verifica o uso de optionalDependencies nem de peerDependencies: o Balcão não
      // declara nenhuma, então qualquer uma é tratada como dependência declarada sem uso
      // verificável. Use dependencies ou devDependencies.
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
      for (const field of ['optionalDependencies', 'peerDependencies']) {
        for (const name of Object.keys(manifest[field] || {})) {
          found.push({ id: 'G10', file: `${pkg}/package.json`, dep: name, detail: `${field}: o knip não verifica o uso (${name}); declare em dependencies` })
        }
      }
      return found
    }),
  )
  return results.flat()
}

// ------------------------------------------------------------------ orquestrador

const GATES = [
  { ids: ['G1'], title: 'tipos (tsc) em api/ e web/', run: gateTypes },
  { ids: ['G2', 'G5', 'G11'], title: 'lint (ESLint) em api/ e web/, env (G5) e endereço fixo (G11)', run: gateLint },
  { ids: ['G3'], title: 'testes unitários da API (vitest)', run: gateTests },
  {
    ids: ['G4', 'G6', 'G7', 'G8', 'G9', 'G12'],
    title: 'camadas, pacotes e ciclos (dependency-cruiser)',
    run: gateDeps,
  },
  { ids: ['G10'], title: 'arquivos, exports e dependências sem uso (knip)', run: gateDeadCode },
]

function parseOnly(argv) {
  const i = argv.indexOf('--only')
  const value = i >= 0 ? argv[i + 1] : argv.find((a) => a.startsWith('--only='))?.slice(7)
  if (i < 0 && value === undefined) return ALL_IDS
  const ids = (value || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
  const unknown = ids.filter((id) => !ALL_IDS.includes(id))
  if (ids.length === 0 || unknown.length) {
    console.error(`--only inválido: ${value}. Use IDs de ${ALL_IDS.join(', ')}.`)
    process.exit(2)
  }
  return ids
}

const idNumber = (id) => Number(id.slice(1))

async function main() {
  const selected = parseOnly(process.argv.slice(2))
  const gates = GATES.filter((g) => g.ids.some((id) => selected.includes(id)))
  const started = Date.now()
  console.log(`Gates do Balcão: ${selected.join(', ')}`)

  const outcomes = await Promise.all(
    gates.map(async (gate) => {
      const t0 = Date.now()
      try {
        const violations = (await gate.run()).filter((v) => selected.includes(v.id))
        return { gate, violations, seconds: (Date.now() - t0) / 1000 }
      } catch (err) {
        return { gate, violations: [], error: err instanceof ToolError ? err.message : err.stack, seconds: (Date.now() - t0) / 1000 }
      }
    }),
  )

  const list = new Map()
  let broken = 0
  for (const { gate, violations, error, seconds } of outcomes) {
    const ids = gate.ids.filter((id) => selected.includes(id)).join('/')
    if (error) {
      broken++
      console.log(`\n[${ids}] ${gate.title}: NÃO RODOU (${seconds.toFixed(1)} s)`)
      console.log(error.replace(/^/gm, '    '))
      continue
    }
    const status = violations.length ? `${violations.length} problema(s)` : 'ok'
    console.log(`\n[${ids}] ${gate.title}: ${status} (${seconds.toFixed(1)} s)`)
    for (const v of violations) {
      console.log(`    ${v.file}: ${v.detail}`)
      const key = `${v.id} ${v.file}${v.dep ? ` ${v.dep}` : ''}`
      list.set(key, v)
    }
  }

  const lines = [...list.keys()].sort((a, b) => {
    const [ia, ...ra] = a.split(' ')
    const [ib, ...rb] = b.split(' ')
    return idNumber(ia) - idNumber(ib) || ra.join(' ').localeCompare(rb.join(' '))
  })
  const total = ((Date.now() - started) / 1000).toFixed(1)
  console.log('')
  if (broken) {
    for (const { gate, error } of outcomes) {
      if (error) lines.push(...gate.ids.filter((id) => selected.includes(id)).map((id) => `${id} (a ferramenta não rodou; veja acima)`))
    }
  }
  if (lines.length === 0) {
    console.log(`Gates passaram: ${selected.join(', ')} (${total} s).`)
    return 0
  }
  console.log(`Violações (${lines.length}):`)
  for (const line of lines) console.log(line)
  console.log(`\nGates falharam (${total} s). Como corrigir sem esconder: GATES.md.`)
  return 1
}

process.exitCode = await main()

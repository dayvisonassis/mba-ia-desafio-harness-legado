// Regras próprias do Balcão para o ESLint, usadas pelos gates G5 e G11 (detalhe em GATES.md).
// O eslint.config.mjs aplica as duas em api/src/ e web/src/, menos nas pastas config/: essa é a
// exceção que as próprias regras definem. Trabalham sobre a AST e o escopo, não sobre o texto:
// comentário e string não contam, e as várias formas de escrever o mesmo acesso contam.

const PROCESS_MODULES = new Set(['process', 'node:process'])
const OS_MODULES = new Set(['os', 'node:os'])
const GLOBAL_OBJECTS = ['globalThis', 'global', 'window', 'self']
const WRAPPERS = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'TSSatisfiesExpression',
  'ParenthesizedExpression',
])

// Nome estático de uma chave ou propriedade; undefined quando ela é calculada em tempo de execução.
function staticKey(node, computed) {
  if (!node) return undefined
  if (!computed) {
    if (node.type === 'Identifier') return node.name
    if (node.type === 'Literal') return String(node.value)
    return undefined
  }
  if (node.type === 'Literal') return String(node.value)
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  return undefined
}

const memberName = (member) => staticKey(member.property, member.computed)
const patternKey = (prop) => (prop.type === 'Property' ? staticKey(prop.key, prop.computed) : undefined)

// Sobe pelos invólucros de tipo e parênteses: (process as any).env conta como process.env.
function outer(node) {
  let current = node
  while (current.parent && WRAPPERS.has(current.parent.type) && current.parent.expression === current) {
    current = current.parent
  }
  return current
}

// Referências a um nome global (não declarado no arquivo): as que o escopo não resolveu e as
// que caíram numa variável global implícita (globals configurados ou libs do TypeScript).
function globalReferences(sourceCode, program, name) {
  const scope = sourceCode.getScope(program)
  const refs = scope.through.filter((ref) => ref.identifier.name === name)
  const variable = scope.set.get(name)
  if (variable && variable.defs.length === 0) refs.push(...variable.references)
  return refs.map((ref) => ref.identifier)
}

// O objeto (process ou import.meta) foi usado de um jeito que expõe env?
// - obj.env, obj['env'], obj[chave dinâmica]
// - const { env } = obj, const { ...resto } = obj, const apelido = obj
// - obj passado adiante (argumento, retorno, atribuição): o env escapa sem ser visto
// Usos que não tocam no env ficam livres: process.exit(), process.cwd(), import.meta.url.
function exposesEnv(ref) {
  const node = outer(ref)
  const parent = node.parent
  if (!parent) return null
  if (parent.type === 'MemberExpression' && parent.object === node) {
    const name = memberName(parent)
    return name === 'env' || name === undefined ? parent : null
  }
  if (parent.type === 'UnaryExpression' && parent.operator === 'typeof') return null
  if (parent.type === 'BinaryExpression') return null
  if (parent.type === 'VariableDeclarator' && parent.init === node) {
    if (parent.id.type !== 'ObjectPattern') return parent
    const keys = parent.id.properties.map(patternKey)
    return keys.some((key) => key === 'env' || key === undefined) ? parent : null
  }
  if (parent.type === 'ExpressionStatement') return null
  return parent
}

const envRule = {
  meta: {
    type: 'problem',
    docs: { description: 'G5: variáveis de ambiente só são lidas nas pastas de configuração' },
    schema: [],
    messages: {
      processEnv:
        'G5: process.env só pode ser lido em api/src/config/. Leia o valor lá e importe a configuração.',
      importMetaEnv:
        'G5: import.meta.env só pode ser lido em web/src/config/. Leia o valor lá e importe a configuração.',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode
    const reported = new Set()
    const report = (node, messageId) => {
      if (!node || reported.has(node)) return
      reported.add(node)
      context.report({ node, messageId })
    }
    const checkProcess = (ref) => report(exposesEnv(ref), 'processEnv')

    const isRequireOf = (node, modules) =>
      node.type === 'CallExpression' &&
      node.callee.type === 'Identifier' &&
      node.callee.name === 'require' &&
      node.arguments.length === 1 &&
      node.arguments[0].type === 'Literal' &&
      modules.has(node.arguments[0].value)

    return {
      // import.meta.env, import.meta['env'], const { env } = import.meta ...
      MetaProperty(node) {
        if (node.meta.name === 'import' && node.property.name === 'meta') report(exposesEnv(node), 'importMetaEnv')
      },
      // require('process').env, const { env } = require('node:process'), const p = require('process')
      CallExpression(node) {
        if (isRequireOf(node, PROCESS_MODULES)) checkProcess(node)
      },
      // import { env } from 'process' / 'node:process'
      ImportDeclaration(node) {
        if (!PROCESS_MODULES.has(node.source.value)) return
        for (const spec of node.specifiers) {
          if (spec.type === 'ImportSpecifier' && staticKey(spec.imported, false) === 'env') report(spec, 'processEnv')
        }
      },
      'Program:exit'(program) {
        // process global
        for (const id of globalReferences(sourceCode, program, 'process')) checkProcess(id)
        // globalThis.process, global['process'], const { process } = globalThis ...
        for (const name of GLOBAL_OBJECTS) {
          for (const id of globalReferences(sourceCode, program, name)) {
            const node = outer(id)
            const parent = node.parent
            if (parent && parent.type === 'MemberExpression' && parent.object === node) {
              const prop = memberName(parent)
              if (prop === 'process') checkProcess(parent)
              else if (prop === undefined) report(parent, 'processEnv')
            } else if (parent && parent.type === 'VariableDeclarator' && parent.init === node && parent.id.type === 'ObjectPattern') {
              if (parent.id.properties.some((p) => ['process', undefined].includes(patternKey(p)))) report(parent, 'processEnv')
            }
          }
        }
        // import process from 'node:process' / import * as proc from 'process'
        for (const scope of sourceCode.scopeManager.scopes) {
          for (const variable of scope.variables) {
            const def = variable.defs[0]
            if (!def || def.type !== 'ImportBinding' || !def.parent || !PROCESS_MODULES.has(def.parent.source?.value)) continue
            if (def.node.type === 'ImportSpecifier') continue
            for (const ref of variable.references) checkProcess(ref.identifier)
          }
        }
      },
    }
  },
}

// ------------------------------------------------------------------ G11

const ADDRESS_PATTERNS = [
  [/\blocalhost\b/i, 'host localhost'],
  [/\b127(?:\.\d{1,3}){3}\b/, 'IP de loopback'],
  [/\b0\.0\.0\.0\b/, 'endereço 0.0.0.0'],
  [/\[::1?\]|^::1$/, 'loopback IPv6'],
  [/[a-z][a-z0-9+.-]*:\/\/[^\s/'"`]*:\d{2,5}(?!\d)/i, 'URL com porta fixa'],
  [/(?:^|[\s'"`=(,:])\/(?:tmp|var\/tmp|private\/tmp|dev\/shm)(?:\/|$)/, 'pasta temporária fixa'],
]

function fixedAddress(text) {
  if (typeof text !== 'string' || text.length === 0) return null
  for (const [pattern, what] of ADDRESS_PATTERNS) if (pattern.test(text)) return what
  return null
}

const addressRule = {
  meta: {
    type: 'problem',
    docs: { description: 'G11: endereço fixo (host, porta, pasta temporária) só na configuração' },
    schema: [],
    messages: {
      fixed:
        'G11: endereço fixo ({{what}}) fora da configuração. Leia de api/src/config/ ou web/src/config/, que recebem os valores da cópia.',
    },
  },
  create(context) {
    const report = (node, what) => context.report({ node, messageId: 'fixed', data: { what } })
    const check = (node, text) => {
      const what = fixedAddress(text)
      if (what) report(node, what)
    }
    const tmpdirNames = new Set()
    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value)
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw)
      },
      JSXText(node) {
        check(node, node.value)
      },
      ImportDeclaration(node) {
        if (!OS_MODULES.has(node.source.value)) return
        for (const spec of node.specifiers) {
          if (spec.type === 'ImportSpecifier' && staticKey(spec.imported, false) === 'tmpdir') tmpdirNames.add(spec.local.name)
        }
      },
      CallExpression(node) {
        const callee = node.callee
        // os.tmpdir(): a pasta temporária do sistema é a mesma para todas as cópias
        if (
          (callee.type === 'MemberExpression' && memberName(callee) === 'tmpdir') ||
          (callee.type === 'Identifier' && tmpdirNames.has(callee.name))
        ) {
          report(node, 'pasta temporária do sistema')
        }
        // app.listen(4000) / server.listen('4000')
        if (callee.type === 'MemberExpression' && memberName(callee) === 'listen' && node.arguments.length > 0) {
          const port = node.arguments[0]
          if (port.type === 'Literal' && (typeof port.value === 'number' || /^\d+$/.test(String(port.value)))) {
            report(port, 'porta fixa')
          }
        }
      },
    }
  },
}

export default {
  meta: { name: 'eslint-plugin-balcao', version: '1.0.0' },
  rules: {
    'env-fora-da-config': envRule,
    'endereco-fixo': addressRule,
  },
}

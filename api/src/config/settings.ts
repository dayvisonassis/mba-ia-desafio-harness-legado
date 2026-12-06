import path from 'path'
import { z } from 'zod'

// Configuração da API e do worker, lida do ambiente (api/.env, que ./balcao up gera por cópia).
// É o único lugar de api/src, junto com ./env, que lê process.env (regra G5).
// Tudo tem padrão, então importar este módulo nunca falha, nem nos testes unitários, que rodam
// sem .env. Os padrões repetem os valores de antes da subida por cópia, exceto a pasta de anexos,
// que fica dentro da própria cópia (.balcao/uploads) para que duas cópias não se misturem.
// O banco fica em ./env (DATABASE_URL é obrigatória e só quem acessa o banco a importa).

const emptyAsMissing = (value: unknown) => (value === '' ? undefined : value)

const schema = z.object({
  PORT: z.preprocess(emptyAsMissing, z.coerce.number().int().positive().default(4000)),
  CORS_ORIGIN: z.preprocess(emptyAsMissing, z.string().default('http://localhost:5173')),
  UPLOAD_DIR: z.preprocess(
    emptyAsMissing,
    z.string().default(path.resolve(__dirname, '..', '..', '..', '.balcao', 'uploads')),
  ),
  JWT_SECRET: z.preprocess(emptyAsMissing, z.string().default('dev-secret')),
  // Qualquer valor diferente de "openai" é o modo fake, que não precisa de chave.
  AI_MODE: z.preprocess(emptyAsMissing, z.string().default('fake')),
  OPENAI_API_KEY: z.string().optional(),
  TRIAGE_INTERVAL_MS: z.preprocess(emptyAsMissing, z.coerce.number().default(2000)),
})

export const settings = schema.parse(process.env)

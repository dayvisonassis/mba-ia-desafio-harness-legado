// Configuração do front, lida das variáveis do Vite (web/.env, que ./balcao up gera por cópia).
// É o único lugar de web/src que lê import.meta.env (regra G5). Sem web/.env, a API padrão é a
// de antes da subida por cópia.
export const API_URL: string = import.meta.env.VITE_API_URL || 'http://localhost:4000'

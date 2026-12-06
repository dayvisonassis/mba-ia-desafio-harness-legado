// Composição: os serviços montados com os repositórios de verdade. As rotas (api/src/http/) e o
// worker usam estas instâncias e nunca os repositórios (G4). Os testes unitários criam os
// serviços com repositórios falsos e não importam este arquivo, que abre o Prisma.
import { attachmentRepository } from '../repositories/attachment-repository'
import { healthRepository } from '../repositories/health-repository'
import { replyRepository } from '../repositories/reply-repository'
import { statsRepository } from '../repositories/stats-repository'
import { ticketRepository } from '../repositories/ticket-repository'
import { triageRepository } from '../repositories/triage-repository'
import { userRepository } from '../repositories/user-repository'
import { AttachmentService } from './attachment-service'
import { AuthService } from './auth-service'
import { HealthService } from './health-service'
import { StatsService } from './stats-service'
import { SuggestionService } from './suggestion-service'
import { TicketService } from './ticket-service'
import { TriageService } from './triage-service'

export const ticketService = new TicketService(ticketRepository, replyRepository)
export const attachmentService = new AttachmentService(attachmentRepository, ticketService)
export const authService = new AuthService(userRepository)
export const suggestionService = new SuggestionService(ticketService, userRepository)
export const statsService = new StatsService(statsRepository)
export const healthService = new HealthService(healthRepository)
export const triageService = new TriageService(triageRepository)

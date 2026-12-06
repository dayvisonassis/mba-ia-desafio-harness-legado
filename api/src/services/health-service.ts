import { HealthRepository } from '../repositories/health-repository'

export class HealthService {
  constructor(private health: HealthRepository) {}

  // Lança se o banco não responder.
  checkDatabase() {
    return this.health.ping()
  }
}

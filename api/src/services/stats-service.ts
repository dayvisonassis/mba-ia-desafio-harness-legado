import { CountRow, StatsRepository } from '../repositories/stats-repository'

// Contagens com zero para quem não tem chamado; "untriaged" agrupa os ainda sem triagem.
function tally(rows: CountRow[], initial: Record<string, number>) {
  const result = { ...initial }
  for (const row of rows) result[row.key || 'untriaged'] = row.count
  return result
}

export class StatsService {
  constructor(private stats: StatsRepository) {}

  async summary() {
    const counts = await this.stats.countTickets()
    return {
      byStatus: tally(counts.byStatus, { open: 0, in_progress: 0, resolved: 0 }),
      byCategory: tally(counts.byCategory, { billing: 0, technical: 0, account: 0, other: 0, untriaged: 0 }),
      byPriority: tally(counts.byPriority, { low: 0, medium: 0, high: 0, urgent: 0, untriaged: 0 }),
    }
  }
}

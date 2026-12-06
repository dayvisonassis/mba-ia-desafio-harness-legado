// Recebe a referência já formatada (formatTicketRef, do ticket-service): importar o
// ticket-service daqui fechava um ciclo entre os dois arquivos (G9).
export function notifyAssignee(ticketRef: string, assigneeId: string) {
  console.log(`[notificacao] chamado ${ticketRef} atribuido para ${assigneeId}`)
}

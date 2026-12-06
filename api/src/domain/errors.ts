// Erro esperado de uma regra de negócio: o código (ex.: 'not_found') e o status HTTP que ele
// significa. Os serviços lançam este erro sem conhecer o Express; o tratador de erros de
// api/src/http/ só o traduz para a resposta { error, message }.
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

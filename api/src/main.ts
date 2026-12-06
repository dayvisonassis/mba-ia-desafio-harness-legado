import { app } from './http/app'
import { settings } from './config/settings'

app.listen(settings.PORT, () => {
  console.log(`API rodando na porta ${settings.PORT}`)
})

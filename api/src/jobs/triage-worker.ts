import { settings } from '../config/settings'
import { triageService } from '../services/container'

const interval = settings.TRIAGE_INTERVAL_MS

async function loop() {
  try {
    await triageService.runOnce()
  } catch (err) {
    console.log('erro no worker', err)
  }
  setTimeout(loop, interval)
}

console.log(`worker de triagem rodando a cada ${interval}ms`)
loop()

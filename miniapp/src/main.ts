import { createSSRApp } from 'vue'
import App from './App.vue'
import { installTelemetryAppHooks } from './utils/telemetry'

export function createApp() {
  const app = createSSRApp(App)
  installTelemetryAppHooks(app)
  return {
    app
  }
}



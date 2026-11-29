import { chromium } from '@playwright/test'
const s = await chromium.launchServer({ headless: true })
console.log(s.wsEndpoint())
await new Promise(() => {})

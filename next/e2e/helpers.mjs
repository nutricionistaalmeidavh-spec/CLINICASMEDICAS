import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server/test/helpers.mjs';
export { start };
export const SHOTS = process.env.SHOTS;
export async function browser() { return chromium.launch({ executablePath: process.env.CHROME || ['/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', '/usr/bin/google-chrome'].find(f => fs.existsSync(f)), args: ['--no-sandbox'] }); }
/** Falha o teste se a página soltar erro, mesmo que o fluxo pareça ter dado certo. */
export async function open(b, url, { mobile = false, errors = [] } = {}) {
  const ctx = await b.newContext({ locale: 'pt-BR', ignoreHTTPSErrors: true, viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 820 }, hasTouch: mobile, isMobile: mobile, reducedMotion: 'reduce' }), page = await ctx.newPage();
  page.setDefaultTimeout(8000); page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()); });
  await page.goto(url); return page;
}
export async function login(page, user, password = 'demonstracao') { await page.getByLabel('Usuário').fill(user); await page.locator('input[type=password]').fill(password); await page.getByRole('button', { name: 'Entrar' }).click(); await page.getByRole('heading', { name: /Olá/ }).waitFor(); }
export async function shot(page, name) { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(350); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } }
/** Barra de rolagem lateral na página inteira é defeito em qualquer tela. */
export const sideways = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

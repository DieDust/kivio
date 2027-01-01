import { test, expect } from '@playwright/test'

for (const [width, lang] of [[980, 'zh'], [700, 'en'], [390, 'zh']]) {
  test(`task editor scrolls to the last field above the fixed footer at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 540 })
    await page.goto(`/scripts/fixtures/scheduled-task.html?lang=${lang}`)
    const dialog = page.getByRole('dialog')
    const footer = dialog.locator('footer')
    const quiet = dialog.locator('.kv-task-editor-right [role="switch"]').last()
    const region = dialog.locator(width > 800 ? '.kv-task-editor-right' : '.kv-task-editor-split')
    await expect(quiet).toBeAttached()
    await dialog.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished)))
    const box = await region.boundingBox()
    const bottom = (await footer.boundingBox()).y
    await page.mouse.move(box.x + box.width - 22, box.y + 60)
    await page.mouse.wheel(0, 2400)
    await expect.poll(async () => (await quiet.boundingBox()).y).toBeLessThan(bottom - 20)
    expect((await quiet.boundingBox()).y).toBeGreaterThan(box.y)
    expect(Math.abs((await footer.boundingBox()).y - bottom)).toBeLessThan(1)
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await quiet.click()
    await expect(quiet).toHaveAttribute('aria-checked', 'true')
  })
}

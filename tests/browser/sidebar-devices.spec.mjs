import { expect, test } from '@playwright/test'

for (const cards of [false, true]) {
  test(`only cards retain a device column on hover and host handoff (cards: ${cards})`, async ({ page }) => {
    await page.setViewportSize({ width: 242, height: 420 })
    await page.goto('/scripts/fixtures/sidebar-devices.html' + (cards ? '?cards' : ''))
    const devices = page.locator('[role="img"][data-device-id]')
    const cliIcons = page.locator('img.agent-icon')
    await expect(cliIcons).toHaveCount(4)
    await expect(devices).toHaveCount(cards ? 6 : 0)
    const positions = () => devices.evaluateAll(nodes => nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      return [node.getAttribute('aria-label'), x + width / 2, y + height / 2]
    }))
    for (const width of [242, 320]) {
      await page.setViewportSize({ width, height: 420 })
      await page.mouse.move(1, 400)
      const initial = await positions()
      if (cards) {
        expect(initial.map(([label]) => label)).toEqual(['MacBook', 'Windows', 'MacBook', 'Windows', 'MacBook', 'Windows'])
        expect(new Set(initial.map(([, x]) => x))).toEqual(new Set([width - 21]))
      } else {
        expect(initial).toEqual([])
      }
      const row = page.locator('.kv-conv-row[data-reorder-id]').first()
      await row.hover()
      await expect(row.locator('.kv-conv-actions')).toHaveCSS('opacity', '1')
      expect(await positions()).toEqual(initial)
      const actions = await row.locator('.kv-conv-actions').boundingBox()
      if (cards) expect(actions.x + actions.width).toBeLessThanOrEqual(initial[0][1] - 10)
      else expect(actions.x + actions.width).toBeGreaterThan(width - 20)
      for (const index of [-1, 1, 0]) {
        await page.evaluate(i => window.showDevice(i), index)
        await expect(page.locator('.kv-conv-row[data-reorder-id]')).toHaveCount(index < 0 ? 0 : 3)
        if (index !== -1) await expect(page.locator('.kv-conv-row[data-reorder-id]').first()).toContainText(index ? ' B' : ' A')
        await expect(cliIcons).toHaveCount(4)
        expect(await positions()).toEqual(initial)
      }
    }
  })
}

test('folder and conversation row hover highlights stay within the row even without Tailwind relative', async ({ page }) => {
  await page.setViewportSize({ width: 242, height: 420 })
  await page.goto('/scripts/fixtures/sidebar-devices.html')
  await page.evaluate(() => {
    const root = document.getElementById('root')
    const scroller = document.createElement('div')
    scroller.className = 'kv-sidebar-groups relative'
    scroller.style.height = '360px'
    scroller.innerHTML = `
      <section>
        <div class="mt-1.5 flex flex-col gap-1.5">
          <div class="min-w-0">
            <div id="test-folder-row" class="kv-sidebar-group-row kv-folder-row flex min-w-0 items-center">
              <button type="button" class="flex h-full min-w-0 flex-1 items-center px-2 text-left text-[13px]">Remote Project</button>
            </div>
          </div>
          <div class="min-w-0">
            <div id="test-conv-row" class="kv-conv-row flex min-w-0 items-center">
              <button type="button" class="h-8 min-w-0 flex-1 px-2 text-left text-[13px]">Conversation</button>
            </div>
          </div>
        </div>
      </section>
    `
    root.replaceChildren(scroller)
  })

  for (const [id, expectedHeight] of [['test-folder-row', 30], ['test-conv-row', 30]]) {
    const row = page.locator(`#${id}`)
    await row.hover()
    const beforeHeight = await row.evaluate(el => Number.parseFloat(getComputedStyle(el, '::before').height))
    expect(beforeHeight, `${id} ::before height`).toBeCloseTo(expectedHeight, 0)
  }

  // Verify drag/drop target suppresses active/hover wash even under native-effect.
  await page.evaluate(() => {
    const host = document.createElement('div')
    host.className = 'chat-window-host--native-effect'
    const group = document.createElement('div')
    group.className = 'kv-sidebar-group is-drop-target'
    const row = document.createElement('div')
    row.className = 'kv-sidebar-group-row kv-folder-row is-active'
    group.appendChild(row)
    host.appendChild(group)
    document.getElementById('root').appendChild(host)
  })
  const dropTargetRow = page.locator('.chat-window-host--native-effect .kv-sidebar-group.is-drop-target > .kv-folder-row.is-active')
  await dropTargetRow.hover()
  const dropBeforeBg = await dropTargetRow.evaluate(el => getComputedStyle(el, '::before').backgroundColor)
  expect(dropBeforeBg).toBe('rgba(0, 0, 0, 0)')
})

test('settings sidebar hover and active states stay translucent under native-effect', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 420 })
  await page.goto('/scripts/fixtures/sidebar-devices.html')
  await page.evaluate(() => {
    const root = document.getElementById('root')
    root.innerHTML = `
      <div class="chat-window-host--native-effect">
        <aside class="settings-embedded-nav">
          <button id="s-hover" type="button" class="kv-sidebar-nav-item">
            <span class="kv-sidebar-nav-icon"></span>
            <span class="kv-sidebar-nav-label">消息渠道</span>
          </button>
          <button id="s-active" type="button" class="kv-sidebar-nav-item" aria-current="page">
            <span class="kv-sidebar-nav-icon"></span>
            <span class="kv-sidebar-nav-label">远程访问</span>
          </button>
          <div id="s-footer" class="kv-side-option is-active">Kivio</div>
        </aside>
      </div>
    `
  })
  const parseAlpha = (color) => {
    const srgb = color.match(/\/\s*([\d.]+)\)/)
    if (srgb) return Number(srgb[1])
    const rgba = color.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/)
    if (rgba) return Number(rgba[1])
    return 1
  }
  await page.locator('#s-hover').hover()
  await expect.poll(async () => {
    const hoverBg = await page.locator('#s-hover').evaluate(el => getComputedStyle(el).backgroundColor)
    return parseAlpha(hoverBg)
  }).toBeCloseTo(0.05, 2)
  const activeBg = await page.locator('#s-active').evaluate(el => getComputedStyle(el).backgroundColor)
  const footerBg = await page.locator('#s-footer').evaluate(el => getComputedStyle(el).backgroundColor)
  const activeIconColor = await page.locator('#s-active .kv-sidebar-nav-icon').evaluate(el => getComputedStyle(el).color)
  const activeTextColor = await page.locator('#s-active').evaluate(el => getComputedStyle(el).color)
  expect(parseAlpha(activeBg), `active bg: ${activeBg}`).toBeCloseTo(0.08, 2)
  expect(parseAlpha(footerBg), `footer bg: ${footerBg}`).toBeCloseTo(0.08, 2)
  expect(activeIconColor).toBe(activeTextColor)
})

test('dock segments, sticky headers, PR fade mask, and cutout rings stay translucent under native-effect', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 420 })
  await page.goto('/scripts/fixtures/sidebar-devices.html')
  await page.evaluate(async () => {
    await import('/src/styles/chat-04-dock-pr.css')
    await import('/src/chat/bots/bots.css')
    document.getElementById('root').innerHTML = `
      <div class="chat-window-host--native-effect">
        <aside class="chat-sidebar-shell">
          <div class="kv-sidebar-group-row is-active" id="n-group">
            <span class="kv-bot-avatar-badge" id="n-bot-badge">1</span>
            <span class="kv-bot-run-dot" id="n-bot-run"></span>
          </div>
          <button type="button" class="kv-side-option" id="n-more">展开显示</button>
        </aside>
        <aside class="chat-dock-shell">
          <div class="chat-dock-sticky-header" id="n-sticky">Changes</div>
          <div class="chat-dock-seg-active" id="n-dock-seg">Changes</div>
          <div class="chat-pr-segment-thumb" id="n-pr-thumb"></div>
          <span class="chat-pr-filter-dot" id="n-pr-dot"></span>
          <span class="chat-pr-state-conflict" id="n-pr-conflict"></span>
          <div class="chat-pr-body is-clipped" id="n-pr-body">body</div>
        </aside>
      </div>
    `
  })
  const parseAlpha = (color) => {
    const srgb = color.match(/\/\s*([\d.]+)\)/)
    if (srgb) return Number(srgb[1])
    const rgba = color.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/)
    if (rgba) return Number(rgba[1])
    return 1
  }
  await page.locator('#n-more').hover()
  await expect.poll(async () => parseAlpha(await page.locator('#n-more').evaluate(el => getComputedStyle(el).backgroundColor))).toBeCloseTo(0.05, 2)
  const styles = await page.evaluate(() => {
    const s = id => getComputedStyle(document.getElementById(id))
    return {
      rowBg: s('n-group').getPropertyValue('--kv-row-bg').trim(),
      botBadgeBorder: s('n-bot-badge').borderTopColor,
      botRunBorder: s('n-bot-run').borderTopColor,
      stickyBg: s('n-sticky').backgroundColor,
      dockSegBg: s('n-dock-seg').backgroundColor,
      prThumbBg: s('n-pr-thumb').backgroundColor,
      prDotBorder: s('n-pr-dot').borderTopColor,
      prConflictBg: s('n-pr-conflict').backgroundColor,
      prBodyMask: s('n-pr-body').maskImage || s('n-pr-body').webkitMaskImage,
    }
  })
  expect(styles.rowBg).toBe('transparent')
  expect(parseAlpha(styles.botBadgeBorder)).toBe(0)
  expect(parseAlpha(styles.botRunBorder)).toBe(0)
  expect(parseAlpha(styles.stickyBg)).toBeCloseTo(0.86, 2)
  expect(parseAlpha(styles.dockSegBg)).toBeCloseTo(0.09, 2)
  expect(parseAlpha(styles.prThumbBg)).toBeCloseTo(0.09, 2)
  expect(parseAlpha(styles.prDotBorder)).toBe(0)
  expect(parseAlpha(styles.prConflictBg)).toBe(0)
  expect(styles.prBodyMask).toContain('linear-gradient')
})

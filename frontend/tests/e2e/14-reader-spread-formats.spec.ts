import { test, expect } from '@playwright/test'
import { createUser, deleteUser, uploadBook, deleteBook } from '../helpers/testDb'
import { fileURLToPath } from 'url'
import path from 'path'
import { tmpdir } from 'os'
import { unlinkSync, writeFileSync } from 'fs'
import { randomUUID } from 'crypto'
import { MIN_SPREAD_GUTTER, getReaderPaneBounds, resolveHorizontalViewportSegments, resolveStackedViewportSegments, spreadGutterPx } from '../../src/utils/viewportSegments'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const TXT_PATH = path.resolve(__dirname, '../fixtures/minimal.txt')
const EPUB_PATH = path.resolve(__dirname, '../fixtures/minimal.epub')

const LONG_TXT_PATH = path.resolve(__dirname, '../fixtures/long.txt')
const LONG_EPUB_PATH = path.resolve(__dirname, '../fixtures/long.epub')

let testUser: Awaited<ReturnType<typeof createUser>> | undefined
let testBook: Awaited<ReturnType<typeof uploadBook>> | undefined
let temporaryPdfPath: string | undefined

test('Surface Duo geometry selects one left pane or the full spread', () => {
  const horizontal = resolveHorizontalViewportSegments(
    { left: 0, width: 760, top: 0, height: 800 },
    { left: 800, width: 760, top: 0, height: 800 },
  )
  expect(horizontal?.hingeGap).toBe(40)
  expect(getReaderPaneBounds('single', { horizontal, stacked: null }))
    .toEqual({ left: 0, width: 760, top: 0, height: 800 })
  expect(getReaderPaneBounds('spread', { horizontal, stacked: null })).toBeNull()
})

test('portrait-spanned devices select the top pane; bogus stacks are rejected', () => {
  const stacked = resolveStackedViewportSegments(
    { left: 0, width: 720, top: 0, height: 1280 },
    { left: 0, width: 720, top: 1312, height: 1280 },
  )
  expect(stacked?.hingeGap).toBe(32)
  expect(getReaderPaneBounds('single', { horizontal: null, stacked }))
    .toEqual({ left: 0, width: 720, top: 0, height: 1280 })
  // A side-by-side split is not a stack, and a stack is not a side-by-side split.
  expect(resolveStackedViewportSegments(
    { left: 0, width: 760, top: 0, height: 800 },
    { left: 800, width: 760, top: 0, height: 800 },
  )).toBeNull()
  expect(resolveHorizontalViewportSegments(
    { left: 0, width: 720, top: 0, height: 1280 },
    { left: 0, width: 720, top: 1312, height: 1280 },
  )).toBeNull()
})

test('spread gutter keeps a minimum centre gap even without hinge data', () => {
  expect(spreadGutterPx(0, 680, 0.06)).toBe(MIN_SPREAD_GUTTER)
  expect(spreadGutterPx(120, 680, 0.06)).toBe(120)
  expect(spreadGutterPx(0, 2000, 0.06)).toBe(120)
})

function createMinimalPdf(): string {
  const objects: string[] = []
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  const kids: string[] = []
  for (let index = 0; index < 4; index++) {
    const pageId = 4 + index * 2
    const streamId = pageId + 1
    kids.push(`${pageId} 0 R`)
    const stream = `BT /F1 24 Tf 72 720 Td (Page ${index + 1}) Tj ET`
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >>`
    objects[streamId] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`
  }
  objects[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count 4 >>`
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(pdf)
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`
  }
  const xrefOffset = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f\n`
  for (let id = 1; id < objects.length; id++) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n\n`
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  const filePath = path.join(tmpdir(), `readflix-spread-${randomUUID()}.pdf`)
  writeFileSync(filePath, pdf)
  return filePath
}

test.afterEach(async () => {
  if (testBook) await deleteBook(testBook.id, testUser?.id).catch(() => {})
  if (testUser) await deleteUser(testUser.id).catch(() => {})
  if (temporaryPdfPath) unlinkSync(temporaryPdfPath)
  testBook = undefined
  testUser = undefined
  temporaryPdfPath = undefined
})

async function openBook(page: import('@playwright/test').Page, filePath: string) {
  testUser = await createUser(`__test14_${Date.now()}`)
  testBook = await uploadBook(filePath, testUser.id)
  await page.setViewportSize({ width: 1365, height: 900 })
  await page.addInitScript((id) => localStorage.setItem(`readflix.reader.pageLayout.${id}`, 'spread'), testUser.id)
  await page.goto('/')
  await page.getByText(testUser.name).click()
  await page.waitForURL('/library')
  await page.getByRole('link', { name: `閱讀 ${testBook.title}` }).click()
  await page.waitForURL((url) => url.pathname === `/reader/${testBook?.id}`)
}

test('PDF 雙頁模式並排顯示兩頁，翻頁移動一組', async ({ page }) => {
  temporaryPdfPath = createMinimalPdf()
  await openBook(page, temporaryPdfPath)
  const pdfPages = page.locator('.pdf-document .react-pdf__Page')
  await expect(pdfPages).toHaveCount(2)
  await page.locator('.epub-tap-right').click()
  await expect(page.locator('.pdf-document .react-pdf__Page[data-page-number="3"]')).toBeVisible()
  await expect(pdfPages).toHaveCount(2)
})

test('TXT 雙頁模式以兩欄排版', async ({ page }) => {
  await openBook(page, TXT_PATH)
  await fetch(`http://localhost:3003/api/users/${testUser!.id}/settings`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ writingMode: 'horizontal-tb', fontSize: 18 }),
  })
  await page.reload()
  const content = page.getByTestId('txt-reader-content')
  await expect(content).toBeVisible()
  await expect.poll(() => content.evaluate((element) => getComputedStyle(element).columnCount)).toBe('2')
})

test('手動轉軸寬度：真機全域設定讓閱讀區不疊中軸', async ({ page }) => {
  await openBook(page, EPUB_PATH)
  await page.addInitScript((id) => {
    localStorage.setItem(`readflix.reader.pageLayout.${id}`, 'single')
    localStorage.setItem('readflix.hinge.bar', '48')
  }, testUser!.id)
  await page.setViewportSize({ width: 1392, height: 900 })
  await page.goto(`/reader/${testBook!.id}`)
  await page.waitForSelector('foliate-paginator')
  await page.waitForTimeout(1500)
  const geom = await page.evaluate(() => {
    const pag = document.querySelector('foliate-paginator') as HTMLElement
    const b = pag.getBoundingClientRect()
    return { left: Math.round(b.left), width: Math.round(b.width) }
  })
  // Manual 48px hinge at the centre of 1392: left screen 0..672, minus 48px
  // hinge clearance → paginator spans 0..624.
  expect(geom.left).toBe(0)
  expect(Math.abs(geom.width - 624)).toBeLessThanOrEqual(2)
})

test('duoSim 模擬：展開橫向時閱讀區鎖在左螢幕並留轉軸淨空', async ({ page }) => {
  await openBook(page, EPUB_PATH)
  await page.addInitScript((id) => localStorage.setItem(`readflix.reader.pageLayout.${id}`, 'single'), testUser!.id)
  await page.setViewportSize({ width: 1392, height: 900 })
  await page.goto(`/reader/${testBook!.id}?duoSim=landscape-span`)
  await page.waitForSelector('foliate-paginator')
  await page.waitForTimeout(1500)
  const geom = await page.evaluate(() => {
    const pag = document.querySelector('foliate-paginator') as HTMLElement
    const b = pag.getBoundingClientRect()
    return { left: Math.round(b.left), right: Math.round(b.right), width: Math.round(b.width) }
  })
  // Duo 1 spanned: left screen is 0..672; the paginator keeps a 48px hinge
  // clearance inside the pane, so it ends at 624.
  expect(geom.left).toBe(0)
  expect(Math.abs(geom.right - 624)).toBeLessThanOrEqual(2)
  expect(Math.abs(geom.width - 624)).toBeLessThanOrEqual(2)
})

test('直排在小螢幕維持單欄且四邊邊距完整', async ({ page }) => {
  await openBook(page, EPUB_PATH)
  await page.setViewportSize({ width: 720, height: 1280 })
  await page.waitForTimeout(1500)
  const layout = await page.evaluate(() => {
    const pag = document.querySelector('foliate-paginator') as HTMLElement & { shadowRoot: ShadowRoot | null }
    const pane = pag.getBoundingClientRect()
    const container = pag.shadowRoot?.getElementById('container')?.getBoundingClientRect()
    return {
      columns: pag.getAttribute('max-column-count'),
      left: container ? container.left - pane.left : 0,
      right: container ? pane.right - container.right : 0,
      top: container ? container.top - pane.top : 0,
      bottom: container ? pane.bottom - container.bottom : 0,
    }
  })
  expect(layout.columns).toBe('1')
  expect(Math.abs(layout.left - layout.right)).toBeLessThan(8)
  expect(layout.left).toBeGreaterThanOrEqual(40)
  expect(layout.right).toBeGreaterThanOrEqual(40)
  expect(layout.top).toBeGreaterThanOrEqual(20)
  expect(layout.bottom).toBeGreaterThanOrEqual(20)
})

// Surface Duo 1 展開：實體 2700x1800，WebView 不回報螢幕分段。
test.describe('Surface Duo 展開直排', () => {
  test.use({ viewport: { width: 1080, height: 696 }, deviceScaleFactor: 2.5, contextOptions: { screen: { width: 1080, height: 720 } } })

  // 直著拿：上下兩個螢幕。狀態列 24px 在網頁上方，轉軸在螢幕 540px，也就是網頁內 516px。
  // 同一個連線送，否則瀏覽器會以為尺寸沒變而不理會。
  let cdp: import('@playwright/test').CDPSession
  test.beforeEach(async ({ page }) => { cdp = await page.context().newCDPSession(page) })

  async function holdUpright(page: import('@playwright/test').Page) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 696, height: 1056, deviceScaleFactor: 2.5, mobile: false, screenWidth: 720, screenHeight: 1080 })
    await page.waitForTimeout(1500)
    expect(await page.evaluate(() => innerWidth)).toBe(696)
  }

  async function holdSideways(page: import('@playwright/test').Page) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 696, deviceScaleFactor: 2.5, mobile: false, screenWidth: 1080, screenHeight: 720 })
    await page.waitForTimeout(1500)
    expect(await page.evaluate(() => innerWidth)).toBe(1080)
  }

  async function openOnDuo(page: import('@playwright/test').Page, filePath: string, layout: 'single' | 'spread') {
    testUser = await createUser(`__test14_${Date.now()}`)
    testBook = await uploadBook(filePath, testUser.id)
    await page.addInitScript(([id, value]) => localStorage.setItem(`readflix.reader.pageLayout.${id}`, value), [testUser.id, layout])
    await page.goto('/')
    await page.getByText(testUser.name).click()
    await page.waitForURL('/library')
    await page.getByRole('link', { name: `閱讀 ${testBook.title}` }).click()
    await page.waitForURL((url) => url.pathname === `/reader/${testBook?.id}`)
    await page.waitForTimeout(1500)
  }

  // 畫面上每一行字的左右位置（相對於視窗）。
  const visibleLines = (page: import('@playwright/test').Page) => page.evaluate(() => {
    const paginator = document.querySelector('foliate-paginator') as HTMLElement & { getContents(): { doc: Document }[] } | null
    const doc = paginator ? paginator.getContents()[0].doc : document
    const root = paginator ? doc.body : document.querySelector('[data-testid="txt-reader-content"]')!
    const frame = doc.defaultView!.frameElement?.getBoundingClientRect()
    const offset = frame?.left ?? 0
    const lines: { left: number; right: number; top: number; bottom: number; text: string }[] = []
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const range = doc.createRange()
      range.selectNodeContents(walker.currentNode)
      for (const rect of range.getClientRects()) {
        const left = rect.left + offset, right = rect.right + offset
        const top = rect.top + (frame?.top ?? 0), bottom = rect.bottom + (frame?.top ?? 0)
        const view = (paginator ?? root).getBoundingClientRect()
        if (rect.height > 0 && right > 0 && left < innerWidth && bottom > view.top && top < view.bottom) lines.push({ left, right, top, bottom, text: walker.currentNode.textContent!.slice(0, 12) })
      }
    }
    return lines
  })

  // 照內文順序走每個字：同一行只能往下，換行只能往左。crossing 是從上螢幕接到下螢幕的行數。
  const readingOrder = (page: import('@playwright/test').Page) => page.evaluate(() => {
    const paginator = document.querySelector('foliate-paginator') as HTMLElement & { getContents(): { doc: Document }[] } | null
    const doc = paginator ? paginator.getContents()[0].doc : document
    const root = paginator ? doc.body : document.querySelector('[data-testid="txt-reader-content"]')!
    const frame = doc.defaultView!.frameElement?.getBoundingClientRect()
    // 邊距裡裁掉的字（上一頁、下一頁）看不到，不算。
    const view = (paginator?.shadowRoot!.getElementById('container') ?? root).getBoundingClientRect()
    const wrong: string[] = []
    let crossing = 0
    let last: { x: number; y: number } | null = null
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const text = walker.currentNode.nodeValue!
      for (let i = 0; i < text.length; i++) {
        if (/\s/.test(text[i])) continue
        const range = doc.createRange()
        range.setStart(walker.currentNode, i)
        range.setEnd(walker.currentNode, i + 1)
        const rect = range.getBoundingClientRect()
        const x = (rect.left + rect.right) / 2 + (frame?.left ?? 0), y = rect.top + (frame?.top ?? 0)
        if (x < 0 || x > innerWidth || y < view.top || y > view.bottom) continue
        if (last) {
          const sameLine = Math.abs(x - last.x) < 10
          if (sameLine ? y <= last.y : x > last.x) wrong.push(`${text.slice(Math.max(0, i - 5), i + 5)} ${Math.round(last.x)},${Math.round(last.y)} → ${Math.round(x)},${Math.round(y)}`)
          if (sameLine && last.y < 516 && y > 516) crossing++
        }
        last = { x, y }
      }
    }
    return { wrong, crossing }
  })

  const savedProgress = async () => {
    const response = await fetch(`http://localhost:3003/api/users/${testUser!.id}/books/${testBook!.id}/progress`)
    expect(response.ok).toBe(true)
    return ((await response.json()) as { cfi: string }).cfi
  }

  for (const [name, filePath] of [['EPUB', LONG_EPUB_PATH], ['TXT', LONG_TXT_PATH]]) {
    for (const turns of [0, 1, 4, 7]) {
      test(`${name} 翻 ${turns} 頁後來回轉向，進度和頁面都不變`, async ({ page }) => {
        test.setTimeout(90_000)
        await openOnDuo(page, filePath, 'single')
        for (const [start, other] of [[holdSideways, holdUpright], [holdUpright, holdSideways]]) {
          await start(page)
          for (let turn = 0; turn < turns; turn++) {
            await page.locator('.epub-tap-right').click()
            await page.waitForTimeout(300)
          }
          await page.waitForTimeout(1500)
          const lines = await visibleLines(page)
          const progress = await savedProgress()
          let otherLines: typeof lines | undefined
          for (let round = 0; round < 3; round++) {
            await other(page)
            otherLines ??= await visibleLines(page)
            expect(await visibleLines(page), `第 ${round} 輪轉過去`).toEqual(otherLines)
            await start(page)
            expect(await visibleLines(page), `第 ${round} 輪轉回來`).toEqual(lines)
          }
          expect(await savedProgress()).toBe(progress)
        }
      })
    }

    test(`${name} 雙頁：每次翻頁中間都留白`, async ({ page }) => {
      await openOnDuo(page, filePath, 'spread')
      let both = 0
      for (let turn = 0; turn < 12; turn++) {
        const lines = await visibleLines(page)
        expect(lines.filter(({ left, right }) => right > 505 && left < 575), `第 ${turn} 次翻頁`).toEqual([])
        expect(lines.filter(({ left, right }) => left < 0 || right > 1080), `第 ${turn} 次翻頁`).toEqual([])
        if (lines.some(({ left }) => left > 540) && lines.some(({ right }) => right < 540)) both++
        await page.locator('.epub-tap-right').click()
        await page.waitForTimeout(300)
      }
      expect(both).toBeGreaterThan(5)

      // 往回翻、重新開書後位置不變，中間仍留白。
      await page.locator('.epub-tap-left').click()
      await page.waitForTimeout(1500)
      const before = await visibleLines(page)
      await page.reload()
      await page.waitForTimeout(2500)
      expect(await visibleLines(page)).toEqual(before)
    })

    test(`${name} 選單頁也用滿兩個螢幕，轉向後重新排滿`, async ({ page }) => {
      await openOnDuo(page, filePath, 'single')
      const fills = async (label: string) => {
        await page.locator('.epub-tap-right').click()
        await page.waitForTimeout(500)
        const lines = await visibleLines(page)
        expect(lines.filter(({ left, right }) => right > 505 && left < 575), label).toEqual([])
        expect(Math.min(...lines.map(({ left }) => left)), label).toBeLessThan(120)
        expect(Math.max(...lines.map(({ right }) => right)), label).toBeGreaterThan(970)
        expect(Math.max(...lines.map(({ bottom }) => bottom)) - Math.min(...lines.map(({ top }) => top)), label).toBeGreaterThan(500)
      }
      await fills('一開始')
      await holdUpright(page)
      await page.locator('.epub-tap-right').click()
      await page.waitForTimeout(500)
      const lines = await visibleLines(page)
      expect(Math.min(...lines.map(({ left }) => left))).toBeLessThan(120)
      expect(Math.max(...lines.map(({ right }) => right))).toBeGreaterThan(586)
      expect(Math.min(...lines.map(({ top }) => top))).toBeLessThan(130)
      expect(Math.max(...lines.map(({ bottom }) => bottom))).toBeGreaterThan(880)
      await holdSideways(page)
      await fills('轉回來')
    })

    // 真機轉向時尺寸分好幾步才到位，而且書重新載入得慢；最後一定要以最後的尺寸排滿。
    for (const delay of [150, 900]) {
      test(`${name} 慢慢轉向（每步 ${delay}ms）後仍排滿`, async ({ page }) => {
        test.setTimeout(90_000)
        await openOnDuo(page, filePath, 'single')
        await page.locator('.epub-tap-right').click()
        await page.waitForTimeout(500)
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
        const rotate = async (steps: [number, number, number, number][]) => {
          for (const [width, height, screenWidth, screenHeight] of steps) {
            await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2.5, mobile: false, screenWidth, screenHeight })
            await page.waitForTimeout(delay)
          }
          await page.waitForTimeout(4000)
        }
        const extent = async () => {
          const lines = await visibleLines(page)
          return {
            left: Math.min(...lines.map(({ left }) => left)), right: Math.max(...lines.map(({ right }) => right)),
            top: Math.min(...lines.map(({ top }) => top)), bottom: Math.max(...lines.map(({ bottom }) => bottom)),
            onHinge: (upright: boolean) => lines.filter(({ left, right, top, bottom }) => upright ? bottom > 481 && top < 551 : right > 505 && left < 575).length,
          }
        }
        for (let round = 0; round < 2; round++) {
          await rotate([[1080, 696, 720, 1080], [696, 696, 720, 1080], [696, 1056, 720, 1080]])
          const upright = await extent()
          expect(upright.onHinge(true), '直著').toBe(0)
          expect(upright.left, '直著').toBeLessThan(120)
          expect(upright.right, '直著').toBeGreaterThan(586)
          expect(upright.top, '直著').toBeLessThan(130)
          expect(upright.bottom, '直著').toBeGreaterThan(880)
          await rotate([[696, 1056, 1080, 720], [696, 696, 1080, 720], [1080, 696, 1080, 720]])
          const landscape = await extent()
          expect(landscape.onHinge(false), '橫著').toBe(0)
          expect(landscape.left, '橫著').toBeLessThan(120)
          expect(landscape.right, '橫著').toBeGreaterThan(970)
          expect(landscape.bottom - landscape.top, '橫著').toBeGreaterThan(500)
        }
      })
    }

    for (const layout of ['single', 'spread'] as const) {
      test(`${name} 直著拿（${layout}）：每行貫穿上下螢幕，由右到左`, async ({ page }) => {
        await openOnDuo(page, filePath, layout)
        await holdUpright(page)
        const check = async (label: string) => {
          const lines = await visibleLines(page)
          expect(lines.length, label).toBeGreaterThan(0)
          expect(lines.filter(({ top, bottom }) => bottom > 481 && top < 551), label).toEqual([])
          expect(lines.filter(({ left, right, top, bottom }) => left < 0 || right > 696 || top < 0 || bottom > 1056), label).toEqual([])
          return lines
        }
        let both = 0
        for (let turn = 0; turn < 12; turn++) {
          await check(`第 ${turn} 次翻頁`)
          const order = await readingOrder(page)
          expect(order.wrong, `第 ${turn} 次翻頁`).toEqual([])
          if (order.crossing > 3) both++
          await page.locator('.epub-tap-right').click()
          await page.waitForTimeout(300)
        }
        expect(both).toBeGreaterThan(3)

        await page.locator('.epub-tap-left').click()
        await page.waitForTimeout(1500)
        const before = await check('往回翻')
        await page.reload()
        await page.waitForTimeout(2500)
        expect(await check('重新開書')).toEqual(before)

        await page.getByRole('button', { name: '全螢幕閱讀' }).click()
        await page.waitForTimeout(1000)
        await check('全螢幕')
      })
    }

    test(`${name} 橫排直著拿：文字只在上面的螢幕`, async ({ page }) => {
      await openOnDuo(page, filePath, 'single')
      await holdUpright(page)
      await page.getByRole('button', { name: '閱讀設定' }).click()
      await page.getByRole('button', { name: '橫排' }).click()
      await page.keyboard.press('Escape')
      await page.waitForTimeout(2000)
      const box = (await page.locator('.epub-reader-root').boundingBox())!
      expect(box.y + box.height).toBeLessThanOrEqual(490)
      expect(box.height).toBeGreaterThan(300)
    })
  }
})

// Screens one above the other: every vertical line runs from the top screen,
// skips the hinge, and carries on down the bottom screen. Each block of text is
// its own two-column box one line wide, so a paragraph that ends on the top
// screen still leaves the rest of that line empty.

const BLOCKS =
  'address,article,aside,blockquote,center,dd,details,div,dl,dt,fieldset,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,table,ul'
const LARGE_IMAGE_PX = 64

export function stackedLineStyle(hingeGap: number) {
  return {
    columnCount: '2',
    columnWidth: 'auto',
    columnGap: `${hingeGap}px`,
    columnHeight: '1lh',
    columnWrap: 'wrap',
    columnFill: 'auto',
    rowGap: '0',
    orphans: '1',
    widows: '1',
  }
}

const isBlank = (node: Node) => !node.textContent?.trim()

function isMedia(el: Element) {
  if (el.localName === 'img') {
    const { naturalWidth, naturalHeight } = el as HTMLImageElement
    return Math.max(naturalWidth, naturalHeight) > LARGE_IMAGE_PX
  }
  return el.localName === 'svg' || el.localName === 'video'
}

// A line break must start a new line on the top screen and a picture needs a
// box of its own, so split the block around them.
function markLines(block: Element) {
  const doc = block.ownerDocument
  const breaks = [...block.querySelectorAll('br, img, svg, video')].filter(
    (el) => el.localName === 'br' || isMedia(el),
  )
  if (!breaks.length) {
    if (!isBlank(block) || block.querySelector('img')) block.classList.add('rf-lines')
    return
  }
  const pieces: HTMLElement[] = []
  const add = (content: Node, className: string) => {
    const piece = doc.createElement('div')
    piece.className = className
    piece.append(content)
    if (pieces.length) piece.classList.add('rf-continued')
    pieces.push(piece)
    return piece
  }
  for (const el of breaks) {
    const range = doc.createRange()
    range.setStart(block, 0)
    range.setEndBefore(el)
    const before = range.extractContents()
    const isBreak = el.localName === 'br'
    if (!isBlank(before)) add(before, 'rf-lines')
    else if (isBreak) add(before, 'rf-lines').append('\u00a0')
    if (isBreak) {
      el.remove()
      continue
    }
    range.setStart(block, 0)
    range.setEndAfter(el)
    add(range.extractContents(), 'rf-media')
  }
  const rest = doc.createRange()
  rest.selectNodeContents(block)
  const tail = rest.extractContents()
  if (!isBlank(tail)) add(tail, 'rf-lines')
  block.append(...pieces)
  block.classList.add('rf-flow')
}

function markFlow(parent: Element) {
  parent.classList.add('rf-flow')
  let run: Element | null = null
  for (const node of [...parent.childNodes]) {
    const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : null
    if (el && (el.localName === 'style' || el.localName === 'script')) continue
    const hasBlocks = Boolean(el?.querySelector(BLOCKS))
    if (el && (hasBlocks || el.matches(BLOCKS))) {
      if (run) markLines(run)
      run = null
      if (el.localName === 'table') el.classList.add('rf-media')
      else if (hasBlocks) markFlow(el)
      else markLines(el)
      continue
    }
    if (!run) {
      if (!el && isBlank(node)) continue
      run = parent.ownerDocument.createElement('div')
      parent.insertBefore(run, node)
    }
    run.append(node)
  }
  if (run) markLines(run)
}

/** Lay a book section out in lines that span both screens; 0 undoes it. */
export function applyStackedLines(doc: Document, hingeGap: number) {
  if (!doc?.head || !doc.body) return
  let style = doc.getElementById('__stacked')
  if (!hingeGap) {
    style?.remove()
    return
  }
  if (!doc.body.classList.contains('rf-flow')) markFlow(doc.body)
  if (!style) {
    style = doc.createElement('style')
    style.id = '__stacked'
    doc.head.appendChild(style)
  }
  const lines = Object.entries(stackedLineStyle(hingeGap))
    .map(([name, value]) => `${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: ${value} !important;`)
    .join(' ')
  style.textContent = `
    .rf-flow, .rf-lines, .rf-media { margin-top: 0 !important; margin-bottom: 0 !important; padding-top: 0 !important; padding-bottom: 0 !important; border-top: 0 !important; border-bottom: 0 !important; height: auto !important; max-height: none !important; float: none !important; break-inside: auto !important; list-style-position: inside !important; }
    a.rf-flow, span.rf-flow { display: block !important; }
    .rf-lines { ${lines} }
    .rf-lines, .rf-lines * { line-height: 1.8 !important; }
    .rf-lines rt { line-height: 1 !important; }
    .rf-lines :is(sup, sub) { line-height: 0 !important; }
    .rf-lines img { height: 1em !important; width: auto !important; }
    .rf-continued { text-indent: 0 !important; }
    .rf-media { display: block !important; height: calc(50% - ${hingeGap / 2}px) !important; text-indent: 0 !important; }
  `
}

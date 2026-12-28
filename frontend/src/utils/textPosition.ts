// A reading position that does not depend on the page layout: how many
// characters (pictures count as one, white space as none) come before it.

const isPicture = (node: Node) => node.nodeName.toLowerCase() === 'img' || node.nodeName.toLowerCase() === 'svg'

const contentWalker = (body: HTMLElement) =>
  body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)

const countText = (text: string) => text.replace(/\s+/g, '').length

export function textOffsetOf(range: Range): number | null {
  const { startContainer, startOffset } = range
  const body = startContainer.ownerDocument?.body
  // The paginator falls back to the body when it finds nothing on the page.
  if (!body || startContainer === body) return null
  const walker = contentWalker(body)
  let count = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node === startContainer) {
      return node.nodeType === 3 ? count + countText(node.nodeValue!.slice(0, startOffset)) : count
    }
    if (node.nodeType === 3) count += countText(node.nodeValue!)
    else if (isPicture(node)) count++
  }
  return null
}

export function anchorAtTextOffset(doc: Document, offset: number): Range | Element | null {
  const walker = contentWalker(doc.body)
  let count = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType !== 3) {
      if (!isPicture(node)) continue
      if (count === offset) return node as Element
      count++
      continue
    }
    const text = node.nodeValue!
    const length = countText(text)
    if (offset >= count + length) {
      count += length
      continue
    }
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i])) continue
      if (count === offset) {
        const range = doc.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        return range
      }
      count++
    }
  }
  return null
}

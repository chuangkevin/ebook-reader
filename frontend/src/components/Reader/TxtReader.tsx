import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import './EpubReader.css'
import { READER_FONT_FAMILY } from '../../utils/readerFont'
import { stackedLineStyle } from '../../utils/stackedLines'
import { measureViewportHingeGap, MIN_SPREAD_GUTTER, supportsVerticalSpread } from '../../utils/viewportSegments'

export interface TxtReaderHandle {
  next: () => Promise<void>
  prev: () => Promise<void>
  goTo: (href: string) => Promise<void>
  goToFraction: (fraction: number) => Promise<void>
}

interface TxtReaderProps {
  bookId: string
  theme?: 'light' | 'dark' | 'sepia'
  userId: string
  initialProgress?: string
  writingMode: 'vertical-rl' | 'horizontal-tb'
  pageLayout: 'single' | 'spread' | 'stacked'
  fontSize: number
  tapZoneLayout?: 'default' | 'bottom-next' | 'bottom-prev'
  onCenterTap?: () => void
  onProgressChange: (progress: string) => void
}

function parseScrollFraction(progress?: string): number {
  if (!progress) return 0
  const parts = progress.split('@@').filter(Boolean)
  if (parts.length < 1) return 0
  const fraction = parseFloat(parts[0])
  return isNaN(fraction) ? 0 : Math.max(0, Math.min(1, fraction))
}

// Position in the text itself, so it survives a change of layout.
function parseTextOffset(progress?: string): number | null {
  const offset = parseInt(progress?.split('@@').filter(Boolean)[4] ?? '', 10)
  return Number.isNaN(offset) ? null : offset
}

const STACKED_SIDE_MARGIN = 24
const STACKED_EDGE_MARGIN = 24

function progressString(fraction: number, offset: number | null): string {
  // Same fields as an EPUB: the fourth is the share of the whole book.
  const share = fraction.toFixed(6)
  return `@@${share}@@1${offset === null ? '' : `@@${share}@@${offset}`}`
}

function snapToSpread(offset: number, width: number): number {
  return Math.round(offset / width) * width
}

const TxtReader = forwardRef<TxtReaderHandle, TxtReaderProps>(
  ({ bookId, theme = 'light', initialProgress, writingMode, pageLayout, fontSize, tapZoneLayout = 'default', onCenterTap, onProgressChange }, ref) => {
    const containerRef = useRef<HTMLDivElement>(null)
    const [text, setText] = useState<string>('')
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(false)
    const verticalSpread = writingMode === 'vertical-rl' && pageLayout !== 'single' && supportsVerticalSpread()
    // One page over both screens, each line running down past the hinge.
    const stacked = pageLayout === 'stacked'
    const [spread, setSpread] = useState<{ width: number; height: number; gap: number; count: number } | null>(null)
    const textRef = useRef<HTMLDivElement>(null)
    const fractionRef = useRef(0)
    const offsetRef = useRef(parseTextOffset(initialProgress))
    const lines = useMemo(() => {
      if (!stacked || !text) return null
      let start = 0
      return text.split('\n').map((line) => {
        const item = { line, start }
        start += line.length + 1
        return item
      })
    }, [stacked, text])

    // Kept between renders: a whole book is thousands of lines.
    const stackedGap = spread?.gap
    const stackedContent = useMemo(() => {
      if (!lines || stackedGap === undefined) return null
      const style = { minWidth: '1lh', ...stackedLineStyle(stackedGap) } as React.CSSProperties
      return lines.map(({ line, start }) => <div key={start} style={style}>{line}</div>)
    }, [lines, stackedGap])

    const onProgressChangeRef = useRef(onProgressChange)
    useEffect(() => { onProgressChangeRef.current = onProgressChange }, [onProgressChange])

    const initialFraction = useRef(parseScrollFraction(initialProgress))
    const progressRestoredRef = useRef(false)
    // Where the reader was last scrolled to by code, not by the user.
    const settledScrollRef = useRef<number | null>(null)

    // How far into the book the character at `offset` sits, along the scroll axis.
    const distanceOf = useCallback((offset: number) => {
      const el = containerRef.current
      const root = textRef.current ?? el
      if (!el || !root) return null
      let node: Node | null = root.firstChild
      let index = offset
      if (lines) {
        let low = 0, high = lines.length - 1
        while (low < high) {
          const mid = Math.ceil((low + high) / 2)
          if (lines[mid].start <= offset) low = mid
          else high = mid - 1
        }
        const block = root.children[low]
        node = block?.firstChild ?? block ?? null
        index = offset - lines[low].start
      }
      if (!node) return null
      const range = document.createRange()
      if (node.nodeType === Node.TEXT_NODE) {
        const length = node.nodeValue!.length
        index = Math.max(0, Math.min(index, length - 1))
        range.setStart(node, index)
        range.setEnd(node, Math.min(index + 1, length))
      } else range.selectNode(node)
      const rects = range.getClientRects()
      const rect = rects[rects.length - 1] ?? range.getBoundingClientRect()
      return el.getBoundingClientRect().right - rect.right - el.scrollLeft
    }, [lines])

    const firstVisibleOffset = useCallback(() => {
      const el = containerRef.current
      if (!el || !text || writingMode !== 'vertical-rl') return null
      const start = -el.scrollLeft
      let low = 0, high = text.length - 1
      while (low < high) {
        const mid = Math.floor((low + high) / 2)
        if ((distanceOf(mid) ?? 0) >= start - 1) high = mid
        else low = mid + 1
      }
      while (low < text.length - 1 && /\s/.test(text[low])) low++
      return low
    }, [text, writingMode, distanceOf])

    // Show the saved position without counting it as the user moving.
    const settle = useCallback(() => {
      const el = containerRef.current
      if (!el) return
      if (writingMode === 'vertical-rl') {
        const distance = offsetRef.current === null ? null : distanceOf(offsetRef.current)
        const max = el.scrollWidth - el.clientWidth
        el.scrollLeft = distance === null
          ? -(verticalSpread ? snapToSpread(fractionRef.current * max, el.clientWidth) : fractionRef.current * max)
          : -(verticalSpread ? Math.floor(distance / el.clientWidth) * el.clientWidth : distance)
        settledScrollRef.current = el.scrollLeft
      } else {
        el.scrollTop = fractionRef.current * (el.scrollHeight - el.clientHeight)
        settledScrollRef.current = el.scrollTop
      }
    }, [writingMode, verticalSpread, distanceOf])

    // Fetch text content
    useEffect(() => {
      setLoading(true)
      setError(false)
      progressRestoredRef.current = false
      fetch(`/api/books/${bookId}/file`)
        .then((res) => {
          if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`)
          return res.arrayBuffer()
        })
        .then((buf) => {
          const decoded = new TextDecoder('utf-8').decode(buf)
          setText(decoded)
          setLoading(false)
        })
        .catch((err) => {
          console.error('[TxtReader] fetch error:', err)
          setError(true)
          setLoading(false)
        })
    }, [bookId])

    // Vertical spread: measure the screen, then how many spreads the text fills.
    useLayoutEffect(() => {
      const el = containerRef.current
      if (!verticalSpread || !el) {
        setSpread(null)
        return
      }
      const measure = () => {
        const width = el.clientWidth
        const height = el.clientHeight
        const gap = measureViewportHingeGap()
        const range = document.createRange()
        if (textRef.current) range.selectNodeContents(textRef.current)
        const count = Math.max(1, Math.ceil((range.getBoundingClientRect().width + (stacked ? STACKED_SIDE_MARGIN : gap / 2)) / width))
        setSpread((old) => old && old.width === width && old.height === height && old.gap === gap && old.count === count
          ? old : { width, height, gap, count })
      }
      measure()
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      document.fonts.addEventListener('loadingdone', measure)
      return () => {
        observer.disconnect()
        document.fonts.removeEventListener('loadingdone', measure)
      }
    }, [verticalSpread, stacked, text, loading, fontSize, spread])

    // Keep whole spreads on screen when the layout changes.
    useLayoutEffect(() => {
      if (spread && progressRestoredRef.current) settle()
    }, [spread, settle])

    // Restore scroll position after text is loaded and rendered
    useEffect(() => {
      if (loading || progressRestoredRef.current) return
      const el = containerRef.current
      if (!el) return

      const fraction = initialFraction.current
      fractionRef.current = fraction
      if (fraction <= 0 && !offsetRef.current) {
        progressRestoredRef.current = true
        return
      }

      // Use rAF to ensure layout has settled after text render
      const raf = requestAnimationFrame(() => {
        if (!containerRef.current) return
        settle()
        progressRestoredRef.current = true
        // Report initial progress so the book appears in "繼續閱讀"; an exact
        // position is already saved and must not move when the device rotates.
        if (offsetRef.current === null) {
          offsetRef.current = firstVisibleOffset()
          onProgressChangeRef.current(progressString(fraction, offsetRef.current))
        }
      })
      return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loading])

    // Track scroll and report progress
    const handleScroll = useCallback(() => {
      const el = containerRef.current
      if (!el) return

      const isVertical = writingMode === 'vertical-rl'
      const settled = settledScrollRef.current
      if (settled !== null && Math.abs((isVertical ? el.scrollLeft : el.scrollTop) - settled) < 1) return
      settledScrollRef.current = null
      let fraction: number
      if (isVertical) {
        const maxScroll = el.scrollWidth - el.clientWidth
        fraction = maxScroll > 0 ? Math.abs(el.scrollLeft) / maxScroll : 0
      } else {
        const maxScroll = el.scrollHeight - el.clientHeight
        fraction = maxScroll > 0 ? el.scrollTop / maxScroll : 0
      }
      fraction = Math.max(0, Math.min(1, fraction))
      fractionRef.current = fraction
      offsetRef.current = firstVisibleOffset()
      onProgressChangeRef.current(progressString(fraction, offsetRef.current))
    }, [writingMode, firstVisibleOffset])

    // Scroll by one "page" forward
    const scrollForward = useCallback(() => {
      const el = containerRef.current
      if (!el) return
      settledScrollRef.current = null
      const isVertical = writingMode === 'vertical-rl'
      if (isVertical) {
        // vertical-rl: positive scrollLeft moves left (which is "back"), negative is "forward"
      el.scrollLeft -= el.clientWidth * (pageLayout !== 'single' ? 1 : 0.8)
      } else {
        el.scrollTop += el.clientHeight * (pageLayout !== 'single' ? 1 : 0.8)
      }
    }, [writingMode, pageLayout])

    // Scroll by one "page" backward
    const scrollBackward = useCallback(() => {
      const el = containerRef.current
      if (!el) return
      settledScrollRef.current = null
      const isVertical = writingMode === 'vertical-rl'
      if (isVertical) {
        el.scrollLeft += el.clientWidth * (pageLayout !== 'single' ? 1 : 0.8)
      } else {
        el.scrollTop -= el.clientHeight * (pageLayout !== 'single' ? 1 : 0.8)
      }
    }, [writingMode, pageLayout])

    useImperativeHandle(ref, () => ({
      next: async () => scrollForward(),
      prev: async () => scrollBackward(),
      goTo: async () => {
        // TXT has no chapter navigation
      },
      goToFraction: async (fraction: number) => {
        const el = containerRef.current
        if (!el) return
        settledScrollRef.current = null
        if (writingMode === 'vertical-rl') {
          const offset = fraction * (el.scrollWidth - el.clientWidth)
          el.scrollLeft = -(verticalSpread ? snapToSpread(offset, el.clientWidth) : offset)
        }
        else el.scrollTop = fraction * (el.scrollHeight - el.clientHeight)
      },
    }))

    const content = loading ? '正在載入文字…' : error ? '無法載入書籍內容，請重新整理後重試。' : text

    const onNext = () => scrollForward()
    const onPrev = () => scrollBackward()

    return (
      <div className="epub-reader-root" style={{ background: theme === 'dark' ? '#181a19' : theme === 'sepia' ? '#f5ecd7' : '#ffffff', color: theme === 'dark' ? '#f0eee7' : '#252c28' }}>
        {/* Tap zones */}
        {tapZoneLayout === 'default' ? (
          <>
            <div className="epub-tap-zone epub-tap-left" onClick={onPrev} />
            <div className="epub-tap-zone epub-tap-center" onClick={onCenterTap} />
            <div className="epub-tap-zone epub-tap-right" onClick={onNext} />
          </>
        ) : (
          <>
            <div
              className="epub-tap-zone epub-tap-top"
              onClick={tapZoneLayout === 'bottom-next' ? onPrev : onNext}
            />
            <div className="epub-tap-zone epub-tap-center-h" onClick={onCenterTap} />
            <div
              className="epub-tap-zone epub-tap-bottom"
              onClick={tapZoneLayout === 'bottom-next' ? onNext : onPrev}
            />
          </>
        )}

        <div
          data-testid="txt-reader-content"
          ref={containerRef}
          onScroll={handleScroll}
          style={{
            width: '100%',
            height: '100%',
            overflow: verticalSpread ? 'hidden' : 'auto',
            writingMode,
            position: 'relative',
            // Even a single column would push overflowing text off the scroll axis.
            columnCount: pageLayout === 'spread' && !verticalSpread ? 2 : 'auto',
            columnGap: pageLayout === 'spread' && !verticalSpread
              ? `max(${MIN_SPREAD_GUTTER}px, 8%)`
              : undefined,
            columnFill: 'auto',
            fontFamily: READER_FONT_FAMILY,
            fontSize: `${fontSize}px`,
            lineHeight: 1.8,
            padding: verticalSpread ? 0 : '1rem',
            boxSizing: 'border-box',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            userSelect: 'none',
            WebkitUserSelect: 'none',
          }}
        >
          {verticalSpread ? (
            <>
              <div
                ref={textRef}
                style={spread ? {
                  boxSizing: 'border-box',
                  width: spread.width,
                  height: spread.height,
                  padding: stacked ? `${STACKED_EDGE_MARGIN}px ${STACKED_SIDE_MARGIN}px` : `24px ${spread.gap / 2}px`,
                  columnWidth: spread.height - 48,
                  columnHeight: `${stacked ? spread.width - STACKED_SIDE_MARGIN * 2 : spread.width / 2 - spread.gap}px`,
                  columnWrap: 'wrap',
                  columnGap: 0,
                  rowGap: stacked ? STACKED_SIDE_MARGIN * 2 : spread.gap,
                  columnFill: 'auto',
                } as React.CSSProperties : undefined}
              >
                {stackedContent ?? content}
              </div>
              {/* Pads the scroll area so the last page turn is a whole spread. */}
              {spread && <div style={{ position: 'absolute', top: 0, right: 0, height: 1, width: spread.width * spread.count }} />}
            </>
          ) : content}
        </div>
      </div>
    )
  }
)

TxtReader.displayName = 'TxtReader'

export default TxtReader

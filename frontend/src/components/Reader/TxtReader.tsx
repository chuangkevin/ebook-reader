import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import './EpubReader.css'
import { READER_FONT_FAMILY } from '../../utils/readerFont'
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

const STACKED_SIDE_MARGIN = 24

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
    // Two bands, one above the other, instead of two pages side by side.
    const stacked = pageLayout === 'stacked'
    const [spread, setSpread] = useState<{ width: number; height: number; gap: number; count: number } | null>(null)
    const textRef = useRef<HTMLDivElement>(null)
    const fractionRef = useRef(0)

    const onProgressChangeRef = useRef(onProgressChange)
    useEffect(() => { onProgressChangeRef.current = onProgressChange }, [onProgressChange])

    const initialFraction = useRef(parseScrollFraction(initialProgress))
    const progressRestoredRef = useRef(false)
    const scrollingProgrammaticallyRef = useRef(false)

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
      const el = containerRef.current
      if (!spread || !el || !progressRestoredRef.current) return
      el.scrollLeft = -snapToSpread(fractionRef.current * (el.scrollWidth - el.clientWidth), spread.width)
    }, [spread])

    // Restore scroll position after text is loaded and rendered
    useEffect(() => {
      if (loading || progressRestoredRef.current) return
      const el = containerRef.current
      if (!el) return

      const fraction = initialFraction.current
      fractionRef.current = fraction
      if (fraction <= 0) {
        progressRestoredRef.current = true
        return
      }

      // Use rAF to ensure layout has settled after text render
      const raf = requestAnimationFrame(() => {
        if (!containerRef.current) return
        const c = containerRef.current
        const isVertical = writingMode === 'vertical-rl'
        scrollingProgrammaticallyRef.current = true
        if (isVertical) {
          // vertical-rl scrolls along scrollLeft (right-to-left, so negative)
          const maxScroll = c.scrollWidth - c.clientWidth
          c.scrollLeft = -(verticalSpread ? snapToSpread(fraction * maxScroll, c.clientWidth) : fraction * maxScroll)
        } else {
          const maxScroll = c.scrollHeight - c.clientHeight
          c.scrollTop = fraction * maxScroll
        }
        progressRestoredRef.current = true
        // Report initial progress so the book appears in "繼續閱讀"
        onProgressChangeRef.current(`@@${fraction.toFixed(6)}@@1`)
        setTimeout(() => { scrollingProgrammaticallyRef.current = false }, 100)
      })
      return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loading])

    // Track scroll and report progress
    const handleScroll = useCallback(() => {
      if (scrollingProgrammaticallyRef.current) return
      const el = containerRef.current
      if (!el) return

      const isVertical = writingMode === 'vertical-rl'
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
      onProgressChangeRef.current(`@@${fraction.toFixed(6)}@@1`)
    }, [writingMode])

    // Scroll by one "page" forward
    const scrollForward = useCallback(() => {
      const el = containerRef.current
      if (!el) return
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
                  padding: stacked ? `${spread.gap / 2}px ${STACKED_SIDE_MARGIN}px` : `24px ${spread.gap / 2}px`,
                  columnWidth: stacked ? Math.floor(spread.height / 2 - spread.gap) : spread.height - 48,
                  columnHeight: `${stacked ? spread.width - STACKED_SIDE_MARGIN * 2 : spread.width / 2 - spread.gap}px`,
                  columnWrap: 'wrap',
                  columnGap: stacked ? spread.gap : 0,
                  rowGap: stacked ? STACKED_SIDE_MARGIN * 2 : spread.gap,
                  columnFill: 'auto',
                } as React.CSSProperties : undefined}
              >
                {content}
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

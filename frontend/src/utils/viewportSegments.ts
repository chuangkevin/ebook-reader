const HINGE_GAP_PROBE = 'max(80px, calc(env(viewport-segment-left 1 0, 50vw) - env(viewport-segment-width 0 0, 50vw)))'

// Minimum blank space reserved at the centre of a two-page spread so text never
// runs into the physical hinge of a folding device. Applied even when the
// browser does not expose `viewport-segment-*` values.
export const MIN_SPREAD_GUTTER = 80

// Extra clearance kept between a single-page pane and the hinge that borders it.
export const HINGE_CLEARANCE = 48

export interface ViewportSegment {
  left: number
  width: number
  top: number
  height: number
}

export interface HorizontalViewportSegments {
  first: ViewportSegment
  second: ViewportSegment
  hingeGap: number
}

// Portrait-spanned foldables stack their screens top/bottom with a horizontal
// hinge between them.
export interface StackedViewportSegments {
  top: ViewportSegment
  bottom: ViewportSegment
  hingeGap: number
}

export interface ViewportSegments {
  horizontal: HorizontalViewportSegments | null
  stacked: StackedViewportSegments | null
}

export function getReaderPaneBounds(
  pageLayout: 'single' | 'spread',
  segments: ViewportSegments | null,
): ViewportSegment | null {
  if (pageLayout !== 'single' || !segments) return null
  if (segments.horizontal) return segments.horizontal.first
  if (segments.stacked) return segments.stacked.top
  return null
}

export function resolveHorizontalViewportSegments(
  first: ViewportSegment,
  second: ViewportSegment,
): HorizontalViewportSegments | null {
  if (first.width <= 0 || second.width <= 0 || first.height <= 0 || second.height <= 0) return null
  if (Math.abs(first.top - second.top) > 2 || Math.abs(first.height - second.height) > 2 || second.left <= first.left) return null
  return {
    first,
    second,
    hingeGap: Math.max(0, second.left - (first.left + first.width)),
  }
}

export function resolveStackedViewportSegments(
  first: ViewportSegment,
  second: ViewportSegment,
): StackedViewportSegments | null {
  const [upper, lower] = first.top <= second.top ? [first, second] : [second, first]
  if (upper.height <= 0 || lower.height <= 0 || upper.width <= 0 || lower.width <= 0) return null
  if (upper.height < 240 || lower.height < 240) return null
  if (Math.abs(upper.left - lower.left) > 2 || Math.abs(upper.width - lower.width) > 2) return null
  const hingeGap = lower.top - (upper.top + upper.height)
  if (hingeGap < 0 || hingeGap > 240) return null
  return { top: upper, bottom: lower, hingeGap }
}

// Central gutter for a two-page spread: the detected hinge when available,
// otherwise the reader's requested margin, never less than MIN_SPREAD_GUTTER.
export function spreadGutterPx(hingeGap: number, pageFlowSize: number, gapFraction: number): number {
  return Math.max(hingeGap, pageFlowSize * gapFraction, MIN_SPREAD_GUTTER)
}

function readViewportSegment(column: number, row: number) {
  if (typeof document === 'undefined') return null
  const probe = document.createElement('div')
  probe.style.cssText = `position:fixed;visibility:hidden;pointer-events:none;left:env(viewport-segment-left ${column} ${row}, 0px);top:env(viewport-segment-top ${column} ${row}, 0px);width:env(viewport-segment-width ${column} ${row}, 0px);height:env(viewport-segment-height ${column} ${row}, 0px)`
  document.body.appendChild(probe)
  const { left, top, width, height } = probe.getBoundingClientRect()
  probe.remove()
  return { left, top, width, height }
}

export function measureViewportSegments(): ViewportSegments {
  const manual = getManualHingeWidth()
  if (manual !== null) return manualViewportSegments(manual)
  const simulated = simulatedViewportSegments()
  if (simulated) return simulated
  // Microsoft Edge on Surface Duo exposes window.visualViewport.segments —
  // the JS twin of the CSS env() probe and far cheaper to read.
  const windowSegs = readWindowSegments()
  if (windowSegs) {
    return {
      horizontal: resolveHorizontalViewportSegments(windowSegs[0], windowSegs[1]),
      stacked: resolveStackedViewportSegments(windowSegs[0], windowSegs[1]),
    }
  }
  const first = readViewportSegment(0, 0)
  const second = readViewportSegment(1, 0)
  if (first && second) {
    const horizontal = resolveHorizontalViewportSegments(first, second)
    if (horizontal) return { horizontal, stacked: resolveStackedViewportSegments(first, second) }
  }
  // Browsers without dual-screen support (Samsung Internet on Surface Duo)
  // never report segments; a Duo-1-sized landscape viewport is spanned, so
  // fall back to a centred 48px hinge. Desktop windows in the same range get
  // the same (still sensible) centre split.
  const viewWidth = window.innerWidth
  const viewHeight = window.innerHeight
  if (isStackedSurfaceDuo()) {
    // The status bar sits above the page, so the hinge is not at its centre.
    const hinge = viewHeight - window.screen.height / 2
    return {
      horizontal: null,
      stacked: resolveStackedViewportSegments(
        { left: 0, width: viewWidth, top: 0, height: hinge - 24 },
        { left: 0, width: viewWidth, top: hinge + 24, height: viewHeight - hinge - 24 },
      ),
    }
  }
  if (
    isSpannedSurfaceDuo() ||
    (viewWidth >= 1300 && viewWidth <= 1450 && viewHeight >= 550 && viewHeight <= 950 &&
      viewWidth / viewHeight >= 1.45)
  ) {
    return manualViewportSegments(48)
  }
  return { horizontal: null, stacked: null }
}

// Vertical two-page spreads need multicol wrapping (Chromium only so far).
export function supportsVerticalSpread(): boolean {
  return typeof CSS !== 'undefined' && CSS.supports('column-wrap', 'wrap') && CSS.supports('column-height', '1px')
}

// Android WebView on Surface Duo reports no segments, and its CSS size depends
// on the display density, so recognise the pair of panels by physical pixels.
export function isSpannedSurfaceDuo(): boolean {
  const { width, height } = window.screen
  const ratio = window.devicePixelRatio
  return Math.abs(width * ratio - 2700) <= 6 && Math.abs(height * ratio - 1800) <= 6
    && Math.abs(window.innerWidth - width) <= 2
}

// The same pair of panels held upright, one screen above the other. The
// navigation bar takes a strip off the side, so allow a narrower window.
function isStackedSurfaceDuo(): boolean {
  const { width, height } = window.screen
  const ratio = window.devicePixelRatio
  return Math.abs(width * ratio - 1800) <= 6 && Math.abs(height * ratio - 2700) <= 6
    && window.innerWidth >= width * 0.9 && window.innerHeight >= height * 0.9
}

// Edge ≥97 on spanned foldables publishes the segment rects here; other
// browsers leave the property undefined.
interface SegmentLike { left: number; top: number; width: number; height: number }

function readWindowSegments(): [ViewportSegment, ViewportSegment] | null {
  if (typeof window === 'undefined') return null
  const segments = (window.visualViewport as (VisualViewport & { segments?: SegmentLike[] }) | null | undefined)?.segments
  if (!Array.isArray(segments) || segments.length !== 2) return null
  const toSeg = (s: SegmentLike): ViewportSegment => ({ left: s.left, top: s.top, width: s.width, height: s.height })
  const sorted = segments.map(toSeg).sort((a, b) => a.top - b.top || a.left - b.left)
  return [sorted[0], sorted[1]]
}

// Duo simulator support: the local duo-simulator page loads the app in a
// Duo-sized iframe and passes ?duoSim=<mode>. Report the simulated segments so
// fold-aware layouts engage exactly like on a physical Surface Duo 1
// (two 672px screens with a 48px hinge gap).
function simulatedViewportSegments(): ViewportSegments | null {
  if (typeof window === 'undefined') return null
  const mode = new URLSearchParams(window.location.search).get('duoSim')
  if (mode === 'landscape-span') {
    const height = window.innerHeight
    const first = { left: 0, width: 672, top: 0, height }
    const second = { left: 720, width: 672, top: 0, height }
    return { horizontal: resolveHorizontalViewportSegments(first, second), stacked: null }
  }
  if (mode === 'portrait-span') {
    const width = window.innerWidth
    const first = { left: 0, width, top: 0, height: 672 }
    const second = { left: 0, width, top: 720, height: 672 }
    return { horizontal: null, stacked: resolveStackedViewportSegments(first, second) }
  }
  return null
}

export function measureHorizontalViewportSegments(): HorizontalViewportSegments | null {
  // Microsoft Edge on Surface Duo exposes window.visualViewport.segments —
  // the JS twin of the CSS env() probe and far cheaper to read.
  const windowSegs = readWindowSegments()
  if (windowSegs) return resolveHorizontalViewportSegments(windowSegs[0], windowSegs[1])
  const first = readViewportSegment(0, 0)
  const second = readViewportSegment(1, 0)
  if (first && second) {
    const horizontal = resolveHorizontalViewportSegments(first, second)
    if (horizontal) return horizontal
  }
  // Duo-1-sized landscape viewport without dual-screen support (Samsung
  // Internet): assume a centred 48px hinge.
  const viewWidth = window.innerWidth
  const viewHeight = window.innerHeight
  if (
    isSpannedSurfaceDuo() ||
    (viewWidth >= 1300 && viewWidth <= 1450 && viewHeight >= 550 && viewHeight <= 950 &&
      viewWidth / viewHeight >= 1.45)
  ) {
    const paneWidth = (viewWidth - 48) / 2
    return resolveHorizontalViewportSegments(
      { left: 0, width: paneWidth, top: 0, height: viewHeight },
      { left: viewWidth - paneWidth, width: paneWidth, top: 0, height: viewHeight },
    )
  }
  return null
}

// 手動轉軸寬度（全域）：真機瀏覽器不吐 viewport segments 時，使用者在 ReaderSettings
// 指定中軸寬度；此時視口被視為橫跨兩個等寬螢幕，全站用此寬度內縮。'auto'/未設定回退自動偵測。
export const MANUAL_HINGE_KEY = 'readflix.hinge.bar'

export function getManualHingeWidth(): number | null {
  if (typeof window === 'undefined') return null
  const raw = window.localStorage.getItem(MANUAL_HINGE_KEY)
  if (!raw || raw === 'auto') return null
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n >= 0 && n <= 256 ? n : null
}

function manualViewportSegments(hingeWidth: number): ViewportSegments {
  const viewWidth = window.innerWidth
  const viewHeight = window.innerHeight
  if (viewWidth > viewHeight) {
    const paneWidth = Math.max(1, (viewWidth - hingeWidth) / 2)
    const first = { left: 0, width: paneWidth, top: 0, height: viewHeight }
    const second = { left: viewWidth - paneWidth, width: paneWidth, top: 0, height: viewHeight }
    return { horizontal: resolveHorizontalViewportSegments(first, second), stacked: null }
  }
  const paneHeight = Math.max(1, (viewHeight - hingeWidth) / 2)
  const first = { left: 0, width: viewWidth, top: 0, height: paneHeight }
  const second = { left: 0, width: viewWidth, top: viewHeight - paneHeight, height: paneHeight }
  return { horizontal: null, stacked: resolveStackedViewportSegments(first, second) }
}

export function measureViewportHingeGap(): number {
  const segments = measureHorizontalViewportSegments()
  if (segments) return Math.max(MIN_SPREAD_GUTTER, segments.hingeGap)
  if (typeof document === 'undefined') return MIN_SPREAD_GUTTER
  const probe = document.createElement('div')
  probe.style.cssText = `position:fixed;visibility:hidden;pointer-events:none;width:${HINGE_GAP_PROBE};height:0;inset:0 auto auto 0`
  document.body.appendChild(probe)
  const width = Number.parseFloat(getComputedStyle(probe).width)
  probe.remove()
  return Number.isFinite(width) ? width : MIN_SPREAD_GUTTER
}

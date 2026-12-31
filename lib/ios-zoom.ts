// iPhone Safari zooms the page in when a focused field's text is under 16px,
// and the back office is drawn at 0.88 (CSS zoom), so its 16px fields land
// near 14px and every tap on one zoomed the page. maximum-scale=1 stops that
// automatic zoom; iOS still lets you pinch to zoom (it ignores the limit for
// pinches since iOS 10). Android does honour it for pinches, so the limit is
// only ever added on iPhone and iPad.

/** iPhone, iPod or iPad (iPadOS reports itself as a Mac with a touch screen) */
export function isIOS(userAgent: string, platform: string, maxTouchPoints: number): boolean {
    return /iPad|iPhone|iPod/.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1)
}

/** The viewport content with maximum-scale=1, keeping everything else */
export function withoutAutoZoom(content: string): string {
    const parts = content
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p && !/^maximum-scale\s*=/i.test(p))
    return [...parts, "maximum-scale=1"].join(", ")
}

/**
 * Adds the limit to the page's viewport tag on iOS and keeps it there: Next.js
 * puts in a fresh tag, without it, while a page loads and on every move to
 * another page. The returned function stops that and puts the tag back as it
 * was (on leaving the back office).
 */
export function preventIOSAutoZoom(doc: Document, nav: Navigator): () => void {
    if (!isIOS(nav.userAgent, nav.platform, nav.maxTouchPoints ?? 0)) return () => {}
    let undo = () => {}
    const limit = () => {
        const meta = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]')
        if (!meta) return
        const before = meta.getAttribute("content") ?? ""
        const limited = withoutAutoZoom(before || "width=device-width, initial-scale=1")
        // Already there: also what stops our own change from setting this off again
        if (before === limited) return
        meta.setAttribute("content", limited)
        undo = () => meta.setAttribute("content", before)
    }
    limit()
    const watcher = typeof MutationObserver === "undefined" ? null : new MutationObserver(limit)
    watcher?.observe(doc.head, { childList: true, subtree: true, attributes: true, attributeFilter: ["content"] })
    return () => {
        watcher?.disconnect()
        undo()
    }
}

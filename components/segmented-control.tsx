"use client"

import { useLayoutEffect, useRef, useState } from "react"
import { motion, useReducedMotion } from "motion/react"

interface SegmentedControlProps<T extends string> {
    options: { id: T; label: string }[]
    /** The selected option; null leaves the control with nothing selected */
    value: T | null
    onChange: (id: T) => void
    itemClassName?: string
    className?: string
}

const THUMB = "rounded-full bg-card shadow-[0_1px_3px_rgba(0,0,0,0.18)]"

/** Where the thumb sits: the selected button's box, in the track's own layout units */
interface ThumbBox {
    x: number
    y: number
    width: number
    height: number
}

/**
 * Pill switch whose white thumb slides to the selected option.
 *
 * The thumb is placed from the buttons' layout offsets (offsetLeft/Width),
 * not from screen measurements: the Calendar page is scaled with CSS zoom,
 * and a screen-measured slide (Motion's layoutId) lands at the wrong scale
 * while it moves. Offsets are in the same units as the thumb's own transform.
 */
export function SegmentedControl<T extends string>({
    options,
    value,
    onChange,
    itemClassName = "px-5",
    className = "",
}: SegmentedControlProps<T>) {
    const still = useReducedMotion()
    const track = useRef<HTMLDivElement>(null)
    const buttons = useRef<(HTMLButtonElement | null)[]>([])
    const [box, setBox] = useState<ThumbBox | null>(null)
    // Slide only when the choice changes; a resize moves the thumb at once
    const [slide, setSlide] = useState(false)
    const lastIndex = useRef<number | null>(null)
    const index = options.findIndex((o) => o.id === value)

    useLayoutEffect(() => {
        const measure = () => {
            const b = index >= 0 ? buttons.current[index] : null
            setBox(b ? { x: b.offsetLeft, y: b.offsetTop, width: b.offsetWidth, height: b.offsetHeight } : null)
        }
        setSlide(lastIndex.current !== null && lastIndex.current !== index)
        lastIndex.current = index
        measure()
        const el = track.current
        if (!el || typeof ResizeObserver === "undefined") return
        // Watching starts with a call of its own: only a real change of size moves the thumb
        let size = `${el.offsetWidth}x${el.offsetHeight}`
        const ro = new ResizeObserver(() => {
            const now = `${el.offsetWidth}x${el.offsetHeight}`
            if (now === size) return
            size = now
            setSlide(false)
            measure()
        })
        ro.observe(el)
        return () => ro.disconnect()
    }, [index, options.length])

    return (
        <div ref={track} className={`relative flex gap-1 p-1 rounded-full bg-muted ${className}`}>
            {box && (
                <motion.span
                    aria-hidden="true"
                    className={`absolute left-0 top-0 ${THUMB}`}
                    initial={false}
                    animate={{ x: box.x, y: box.y, width: box.width, height: box.height }}
                    transition={slide && !still ? { type: "spring", stiffness: 480, damping: 38 } : { duration: 0 }}
                />
            )}
            {options.map((option, i) => (
                <button
                    key={option.id}
                    ref={(el) => {
                        buttons.current[i] = el
                    }}
                    type="button"
                    onClick={() => onChange(option.id)}
                    aria-pressed={value === option.id}
                    className={`relative min-h-11 rounded-full text-[15px] font-semibold text-foreground ${itemClassName}`}
                >
                    {/* Before the first measure (the server render), the thumb sits inside the button */}
                    {!box && value === option.id && <span className={`absolute inset-0 ${THUMB}`} />}
                    <span className="relative">{option.label}</span>
                </button>
            ))}
        </div>
    )
}

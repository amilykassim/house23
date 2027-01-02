"use client"

// What guests say, one at a time: swiped, or turned with the dots.
import { useRef, useState } from "react"
import type { Voice } from "@/lib/reviews"
import { calm } from "./fly"
import s from "./stay.module.css"

export default function Voices({ voices, onRead }: { voices: Voice[]; onRead: (v: Voice) => void }) {
    const rail = useRef<HTMLDivElement>(null)
    const [at, setAt] = useState(0)
    const go = (i: number) => rail.current!.scrollTo({ left: i * rail.current!.clientWidth, behavior: calm() ? "instant" : "smooth" })

    return (
        <>
            <div ref={rail} className={s.voices} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
                {voices.map((v) => (
                    <article key={v.id}>
                        <blockquote>“{v.quote}”</blockquote>
                        <b>{v.name}</b>
                        <small>
                            {v.location} · {v.date}
                        </small>
                        <button type="button" onClick={() => onRead(v)} aria-label={`Read ${v.name}’s full review`}>
                            Read full review
                        </button>
                    </article>
                ))}
            </div>
            <div className={s.dots}>
                {voices.map((v, i) => (
                    <button key={v.id} type="button" onClick={() => go(i)} aria-label={`Review ${i + 1} of ${voices.length}`} aria-current={i === at || undefined}>
                        <i />
                    </button>
                ))}
            </div>
        </>
    )
}

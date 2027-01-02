"use client"

// Booking a stay: one sheet, three short steps, one button. When, who, pay.
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { ArrowLeft, Check, Copy, MessageCircle } from "lucide-react"
import type { HouseData, HousePhoto } from "@/lib/houses"
import { tallOf } from "@/lib/photo-sizes"
import { CHECK_IN_TIME } from "@/lib/stay-times"
import {
    billFor,
    bookingBody,
    cancelTerms,
    checkGuest,
    checkPayment,
    MOMO_CODE,
    rwf,
    shortSpan,
    stayClashes,
    tapDay,
    WHATSAPP_NUMBER,
    whatsappLink,
    type Bill,
    type FormErrors,
    type GuestForm,
    type Rates,
    type StayDates,
} from "@/lib/guest-stay"
import { GuestStepper, Roll, Sheet, StayCalendar, Toast, useSaid, Words } from "./bits"
import { boxOf, calm, flyPhoto } from "./fly"
import { PHOTO_SIZES } from "./photo-bloom"
import s from "./stay.module.css"

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const NEXT = ["Continue", "Continue to payment", "Confirm my stay"]

export interface Outcome {
    /** false: the site could not save it, so it has to reach the host by WhatsApp */
    saved: boolean
}

export function BookingFlow({
    house,
    photos,
    photo,
    photoOnPage,
    dates,
    guests,
    form,
    rates,
    taken,
    today,
    step,
    outcome,
    elsewhere,
    closeRef,
    onDates,
    onGuests,
    onForm,
    onStep,
    onTaken,
    onOutcome,
    onAskClose,
    onClosed,
    onHome,
}: {
    house: HouseData
    photos: HousePhoto[]
    /** the photo in the sheet's head, which comes from the page when it is in sight there */
    photo: HousePhoto
    photoOnPage: () => { el: Element; round: number; src: string } | null
    dates: StayDates
    guests: number
    form: GuestForm
    rates: Rates
    taken: ReadonlySet<string>
    today: string
    step: number
    outcome: Outcome | null
    /** the other house, when it is free on dates this one has just lost */
    elsewhere: { name: string; href: string } | null
    closeRef: React.RefObject<(() => void) | null>
    onDates: (d: StayDates) => void
    onGuests: (n: number) => void
    onForm: (f: GuestForm) => void
    onStep: (n: number) => void
    onTaken: (nights: string[]) => void
    onOutcome: (o: Outcome) => void
    onAskClose: () => void
    onClosed: () => void
    onHome: () => void
}) {
    const [said, say] = useSaid()
    const [errors, setErrors] = useState<FormErrors>({})
    const [sending, setSending] = useState(false)
    const [dir, setDir] = useState(0)
    const [prices, setPrices] = useState(false)
    const [asking, setAsking] = useState(form.requests !== "")
    const busy = useRef(false)
    const thumb = useRef<HTMLImageElement>(null)
    const body = useRef<HTMLDivElement>(null)

    const bill = billFor(dates, rates)
    const clash = stayClashes(dates, taken)
    const ready = bill !== null && !clash
    const request = bill && { house: house.slug, houseName: house.name, from: dates.from!, to: dates.to!, guests, rates, form }

    // The photo on the page shrinks into the head of the sheet, where it stays through the steps
    useLayoutEffect(() => {
        const [to, from] = [thumb.current, photoOnPage()]
        if (!to || !from || calm()) return
        const at = boxOf(from.el)
        if (at.y + at.h < 120) return
        // the sheet is on its way up: where the photo will be once it is there
        const panel = to.closest<HTMLElement>(`.${s.up}`)!
        const rising = panel.getAnimations()
        rising.forEach((a) => a.pause())
        rising.forEach((a) => (a.currentTime = a.effect!.getComputedTiming().endTime!))
        const there = boxOf(to)
        rising.forEach((a) => {
            a.currentTime = 0
            a.play()
        })
        to.style.opacity = "0"
        void flyPhoto(to.closest("dialog")!, from.src, tallOf(photo.src), at, from.round, there, 12, 5).then(() => (to.style.opacity = ""))
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as it opens
    }, [])

    const show = (n: number) => {
        setDir(n > step ? 1 : -1)
        setErrors({})
        onStep(n)
        body.current?.parentElement?.scrollTo({ top: 0 })
    }
    const type = (key: keyof GuestForm) => (value: string) => {
        onForm({ ...form, [key]: value })
        if (errors[key]) setErrors({ ...errors, [key]: undefined })
    }

    /** True when nothing is missing; otherwise the first field that is hops. */
    const passes = (found: FormErrors) => {
        setErrors(found)
        const first = (["name", "email", "phone", "tx"] as const).find((k) => found[k])
        if (!first) return true
        const input = body.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)
        input?.focus({ preventScroll: true })
        input?.scrollIntoView({ block: "center", behavior: calm() ? "auto" : "smooth" })
        if (!calm())
            input?.animate(
                [{ transform: "none" }, { transform: "translateY(-7px)", offset: 0.18 }, { transform: "translateY(3px)", offset: 0.42 }, { transform: "translateY(-3px)", offset: 0.64 }, { transform: "none" }],
                { duration: 600, easing: "cubic-bezier(.22,1,.36,1)" }
            )
        return false
    }

    const send = async () => {
        if (busy.current || !request) return
        busy.current = true
        setSending(true)
        let saved = false
        try {
            const res = await fetch("/api/bookings", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(bookingBody(request)),
            })
            if (res.status === 409) {
                // Taken between the last look and now
                const data = await res.json().catch(() => ({}))
                onTaken(Array.isArray(data.unavailableDates) && data.unavailableDates.length ? data.unavailableDates : [request.from])
                busy.current = false
                setSending(false)
                show(0)
                return
            }
            saved = res.ok
        } catch {
            // No answer: it may or may not have been saved, so it is not sent again from here
        }
        busy.current = false
        setSending(false)
        onOutcome({ saved })
    }

    const next = () => {
        if (!ready || busy.current) return
        if (step === 0) return show(1)
        if (step === 1) return void (passes(checkGuest(form)) && show(2))
        // step 2 can be reached again with the sheet reopened: both pages are checked before anything is sent
        if (Object.keys(checkGuest(form)).length) return show(1)
        if (passes(checkPayment(form))) void send()
    }

    if (outcome && request && bill)
        return (
            <Sheet label={outcome.saved ? "Booking sent" : "Send your booking"} tall className={s.sent} closeRef={closeRef} onAskClose={onAskClose} onClosed={onClosed} head={<span />}>
                <Sent house={house} photos={photos} saved={outcome.saved} form={form} dates={dates} guests={guests} bill={bill} message={whatsappLink(request)} onHome={onHome} />
            </Sheet>
        )

    return (
        <Sheet
            label={`Book ${house.name}`}
            tall
            className={s.flow}
            closeRef={closeRef}
            onAskClose={onAskClose}
            onClosed={onClosed}
            head={
                <>
                    <Image ref={thumb} className={s.thumb} src={photo.src} alt="" width={54} height={66} sizes="128px" draggable={false} />
                    <div className={s.flowHead}>
                        <h2>{house.name}</h2>
                        <p>
                            {ready && (
                                <b>
                                    <Roll>{`$${bill.total}`}</Roll>
                                </b>
                            )}
                            <span>{dates.from && dates.to ? shortSpan(dates.from, dates.to) : `$${rates.pricePerNight} a night`}</span>
                        </p>
                    </div>
                </>
            }
            foot={
                <>
                    <button type="button" className={step ? s.prev : `${s.prev} ${s.off}`} inert={!step} disabled={sending} onClick={() => show(step - 1)} aria-label="Back a step">
                        <ArrowLeft size={20} />
                    </button>
                    <button type="button" className={sending ? `${s.main} ${s.wait}` : s.main} disabled={!ready || sending} onClick={next}>
                        <Words>{NEXT[step]}</Words>
                    </button>
                </>
            }
        >
            <div ref={body} key={step} className={dir > 0 ? s.fromRight : dir < 0 ? s.fromLeft : undefined}>
                {clash && (
                    <div className={s.clashNote} role="alert">
                        <b>Some of those nights were just taken</b>
                        <p>
                            {step ? "Choose other dates to go on. What you typed is kept." : "Choose other dates below."}
                            {form.tx.trim() && " Already paid? Message Deborah and she will sort it out."}
                        </p>
                        {step > 0 && (
                            <button type="button" onClick={() => show(0)}>
                                Change dates
                            </button>
                        )}
                        {/* a plain link: it opens that house afresh, with the dates in its address */}
                        {elsewhere && <a href={elsewhere.href}>{elsewhere.name} is free on those dates</a>}
                        {form.tx.trim() && (
                            <a href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener noreferrer">
                                Message Deborah
                            </a>
                        )}
                    </div>
                )}

                {step === 0 && (
                    <>
                        <h3 className={s.q}>
                            When are you <em>coming?</em>
                        </h3>
                        <StayCalendar
                            dates={dates}
                            taken={taken}
                            today={today}
                            onDay={(day) => {
                                const { said: words, ...d } = tapDay(dates, day, taken)
                                if (words) say(words)
                                onDates(d)
                            }}
                        />
                        <GuestStepper guests={guests} max={house.guests} onChange={onGuests} />
                    </>
                )}

                {step === 1 && (
                    <form onSubmit={submit(next)} noValidate>
                        <h3 className={s.q}>
                            Who is <em>staying?</em>
                        </h3>
                        <Field label="Your name" name="name" value={form.name} error={errors.name} onChange={type("name")} placeholder="Name and surname" autoComplete="name" />
                        <Field label="Email for your booking confirmation" name="email" value={form.email} error={errors.email} onChange={type("email")} placeholder="you@example.com" type="email" autoComplete="email" autoCapitalize="none" />
                        <Field label="Phone number" name="phone" value={form.phone} error={errors.phone} onChange={type("phone")} placeholder="078X XXX XXX" type="tel" autoComplete="tel" />
                        {asking ? (
                            <div className={s.field}>
                                <label htmlFor="stay-requests">Anything you need</label>
                                <textarea id="stay-requests" name="requests" rows={3} value={form.requests} onChange={(e) => type("requests")(e.target.value)} placeholder="Early check-in, extra pillows, airport pickup…" />
                            </div>
                        ) : (
                            <button type="button" className={s.more} onClick={() => setAsking(true)}>
                                Add a request
                            </button>
                        )}
                        <button type="submit" hidden />
                    </form>
                )}

                {step === 2 && bill && (
                    <form onSubmit={submit(next)} noValidate>
                        <h3 className={s.q}>
                            Pay with <em>Mobile Money</em>
                        </h3>
                        <Momo bill={bill} />
                        <Field label="Transaction ID" name="tx" value={form.tx} error={errors.tx} onChange={type("tx")} placeholder="From the MoMo message" autoComplete="off" />
                        <div className={s.flowSum}>
                            <div>
                                <b>{cancelTerms(dates.from!, today).title}</b>
                                <p>{cancelTerms(dates.from!, today).text}</p>
                            </div>
                            <button type="button" className={s.soft} onClick={() => setPrices(true)}>
                                Price details
                            </button>
                        </div>
                        <button type="submit" hidden />
                    </form>
                )}
            </div>
            <Toast said={said} />
            {prices && bill && (
                <Sheet label="Price details" onClosed={() => setPrices(false)}>
                    <dl className={s.bill}>
                        <dt>
                            {plural(bill.nights, "night")} × ${rates.pricePerNight}
                        </dt>
                        <dd>${bill.subtotal}</dd>
                        <dt>Cleaning{bill.cleaning ? "" : " (from 3 nights)"}</dt>
                        <dd>${bill.cleaning}</dd>
                        {bill.service > 0 && (
                            <>
                                <dt>Service</dt>
                                <dd>${bill.service}</dd>
                            </>
                        )}
                        <dt className={s.sum}>Total</dt>
                        <dd className={s.sum}>${bill.total}</dd>
                        <dt>In Rwandan francs</dt>
                        <dd>{rwf(bill.totalRwf)} RWF</dd>
                    </dl>
                </Sheet>
            )}
        </Sheet>
    )
}

const submit = (go: () => void) => (e: React.FormEvent) => {
    e.preventDefault()
    go()
}

function Field({ label, name, error, onChange, ...input }: { label: string; name: string; error?: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange">) {
    const id = `stay-${name}`
    return (
        <div className={error ? `${s.field} ${s.wrong}` : s.field}>
            <label htmlFor={id}>{label}</label>
            <input id={id} name={name} {...input} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} />
            {error && (
                <p id={`${id}-error`} className={s.err}>
                    {error}
                </p>
            )}
        </div>
    )
}

function Momo({ bill }: { bill: Bill }) {
    const [copied, setCopied] = useState(false)
    useEffect(() => {
        if (!copied) return
        const t = setTimeout(() => setCopied(false), 1800)
        return () => clearTimeout(t)
    }, [copied])
    return (
        <div className={s.momo}>
            <p>
                Dial this code and send <b>{rwf(bill.totalRwf)} RWF</b>. The name you see should be <b>Amily</b>.
            </p>
            <button
                type="button"
                className={s.code}
                onClick={() => {
                    navigator.clipboard?.writeText(MOMO_CODE).then(() => setCopied(true), () => {})
                }}
                aria-label="Copy the code"
            >
                <b>{MOMO_CODE}</b>
                <span>
                    {copied ? <Check size={18} /> : <Copy size={18} />}
                    {copied ? "Copied" : "Copy"}
                </span>
            </button>
        </div>
    )
}

function Sent({ house, photos, saved, form, dates, guests, bill, message, onHome }: { house: HouseData; photos: HousePhoto[]; saved: boolean; form: GuestForm; dates: StayDates; guests: number; bill: Bill; message: string; onHome: () => void }) {
    const email = form.email.trim()
    return (
        <div className={s.done}>
            <div className={s.trio} aria-hidden="true">
                {[1, 0, 2].map((i) => photos[i] && <Image key={photos[i].src} src={photos[i].src} alt="" width={150} height={200} sizes={PHOTO_SIZES} />)}
            </div>
            {saved && (
                <span className={s.tick}>
                    <Check size={28} strokeWidth={2.6} />
                </span>
            )}
            <h1>{saved ? `Thank you, ${form.name.trim().split(/\s+/)[0]}` : "One more step"}</h1>
            {saved ? (
                <p className={s.body}>
                    Your request is with Deborah. Once the payment is checked, usually within an hour, your confirmation comes {email ? <>to <b>{email}</b></> : "by phone"}.
                </p>
            ) : (
                <p className={s.body} role="alert">
                    We could not save your booking just now. Send it to Deborah on WhatsApp and she will hold your dates. Please don&apos;t pay again.
                </p>
            )}
            <dl className={s.bill}>
                <dt>{house.name}</dt>
                <dd>{shortSpan(dates.from!, dates.to!)}</dd>
                <dt>Check-in</dt>
                <dd>From {CHECK_IN_TIME}</dd>
                <dt>Guests</dt>
                <dd>{guests}</dd>
                <dt className={s.sum}>Sent by MoMo</dt>
                <dd className={s.sum}>{rwf(bill.totalRwf)} RWF</dd>
            </dl>
            <a className={s.main} href={message} target="_blank" rel="noopener noreferrer">
                <MessageCircle size={20} /> {saved ? "Message Deborah" : "Send it on WhatsApp"}
            </a>
            <Link className={s.link} href="/check-in-check-out">
                How check-in works
            </Link>
            <button type="button" className={s.link} onClick={onHome}>
                Back to the homes
            </button>
        </div>
    )
}

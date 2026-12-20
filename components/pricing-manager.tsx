"use client"

import { useState, useEffect, useRef } from "react"
import { DollarSign, Check, ChevronDown, Loader2, Pencil } from "lucide-react"
import { toast } from "sonner"
import { houses } from "@/lib/houses"
import { savingsPercent, type HousePricing, type PricingData } from "@/lib/pricing"
import { USD_TO_RWF, formatRwf } from "@/lib/currency"
import { SegmentedControl } from "@/components/segmented-control"
import { Skeleton } from "@/components/admin-motion"

type Field = keyof HousePricing

const FIELD_LABEL: Record<Field, string> = {
    pricePerNight: "Nightly rate",
    cleaningFee: "Cleaning fee",
    serviceFee: "Service fee",
    airbnbPricePerNight: "Airbnb price",
}

/** The tiles under the nightly rate, in order */
const SMALL_FIELDS: Field[] = ["cleaningFee", "serviceFee", "airbnbPricePerNight"]

interface EditState {
    /** The field open for editing, or null */
    field: Field | null
    value: string
    saving: boolean
    onEdit: (field: Field, current: number) => void
    onChange: (value: string) => void
    onSave: (field: Field) => void
    onCancel: () => void
}

/** One price: its label, the figure (click to edit) and, for the nightly rate, francs underneath */
function PriceTile({ field, value, big, edit }: { field: Field; value: number; big?: boolean; edit: EditState }) {
    const isEditing = edit.field === field
    return (
        <div
            className={`rounded-2xl border transition-colors ${big ? "p-4 sm:p-5" : "p-3 sm:p-4"} ${
                isEditing ? "border-[#222222] bg-card" : "border-transparent bg-muted/50 hover:bg-muted/80"
            }`}
        >
            <span className={`block font-medium text-muted-foreground ${big ? "text-xs" : "text-[11px] sm:text-xs"}`}>
                {FIELD_LABEL[field]}
            </span>
            {isEditing ? (
                <div className="mt-1.5 flex items-center gap-1.5">
                    <div className="relative flex-1 min-w-0">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
                        <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="1"
                            aria-label={FIELD_LABEL[field]}
                            value={edit.value}
                            onChange={(e) => edit.onChange(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") edit.onSave(field)
                                else if (e.key === "Escape") edit.onCancel()
                            }}
                            autoFocus
                            className="w-full pl-6 pr-2 py-1.5 text-base font-semibold bg-background border border-border rounded-lg outline-none focus:border-[#222222] text-foreground [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={() => edit.onSave(field)}
                        disabled={edit.saving}
                        aria-label={`Save ${FIELD_LABEL[field].toLowerCase()}`}
                        className="w-8 h-8 rounded-lg bg-foreground text-background flex items-center justify-center disabled:opacity-50 shrink-0"
                    >
                        {edit.saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    </button>
                </div>
            ) : (
                <button
                    type="button"
                    onClick={() => edit.onEdit(field, value)}
                    aria-label={`Edit ${FIELD_LABEL[field].toLowerCase()}`}
                    className="group mt-1 w-full flex items-center justify-between gap-2 text-left"
                >
                    <span className="flex items-baseline gap-1.5 min-w-0">
                        <span className={`font-bold tracking-[-0.02em] text-foreground ${big ? "text-[34px] leading-none" : "text-xl"}`}>
                            ${value}
                        </span>
                        {big && <span className="text-sm text-muted-foreground">/ night</span>}
                    </span>
                    <Pencil className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40 group-hover:text-muted-foreground" />
                </button>
            )}
            {big && !isEditing && (
                <span className="mt-2 block text-xs text-muted-foreground">≈ {formatRwf(value * USD_TO_RWF)}</span>
            )}
        </div>
    )
}

/** One house's prices: the house, the nightly rate up top, the three other figures beneath */
export function PricingHouse({
    house,
    pricing,
    edit,
}: {
    house: { name: string; location: string; heroImage: string }
    pricing: HousePricing
    edit: EditState
}) {
    const percent = savingsPercent(pricing)
    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
                <img src={house.heroImage} alt="" className="w-11 h-11 rounded-xl object-cover shrink-0" />
                <div className="flex-1 min-w-0">
                    <h3 className="text-[15px] font-semibold text-foreground truncate">{house.name}</h3>
                    <p className="text-xs text-muted-foreground truncate">{house.location}</p>
                </div>
                {percent !== null && (
                    <span className="shrink-0 px-2.5 py-1 rounded-full bg-green-500/10 text-[11px] font-semibold text-green-700 dark:text-green-400">
                        {percent}% less than Airbnb
                    </span>
                )}
            </div>
            <PriceTile field="pricePerNight" value={pricing.pricePerNight} big edit={edit} />
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
                {SMALL_FIELDS.map((field) => (
                    <PriceTile key={field} field={field} value={pricing[field]} edit={edit} />
                ))}
            </div>
        </div>
    )
}

export function PricingManager({ defaultOpen = false }: { defaultOpen?: boolean } = {}) {
    // Closed at first: prices and the house photo load on the first open only
    const [open, setOpen] = useState(defaultOpen)
    const fetched = useRef(false)
    const [pricing, setPricing] = useState<PricingData | null>(null)
    const [loading, setLoading] = useState(true)
    // House 23 (the first house) opens first; the switch slides to the others
    const [selected, setSelected] = useState(houses[0]?.slug ?? "")
    const [slideDir, setSlideDir] = useState<"next" | "prev" | null>(null)
    const [editingField, setEditingField] = useState<Field | null>(null)
    const [editValue, setEditValue] = useState("")
    const [saving, setSaving] = useState(false)

    useEffect(() => {
        if (!open || fetched.current) return
        fetched.current = true
        fetch("/api/prices")
            .then((res) => res.json())
            .then((data) => setPricing(data))
            .catch(() => {})
            .finally(() => setLoading(false))
    }, [open])

    const pickHouse = (slug: string) => {
        if (slug === selected) return
        const from = houses.findIndex((h) => h.slug === selected)
        const to = houses.findIndex((h) => h.slug === slug)
        setSlideDir(to > from ? "next" : "prev")
        setSelected(slug)
        setEditingField(null)
    }

    const handleSave = async (slug: string, field: Field) => {
        const numValue = parseFloat(editValue)

        if (isNaN(numValue) || numValue < 0) {
            toast("Invalid price", {
                icon: "⚠️",
                description: "Please enter a valid number",
                duration: 3000,
                unstyled: true,
                classNames: {
                    toast: "w-full flex items-start gap-3 bg-red-500/10 border border-red-200/60 dark:border-red-500/20 rounded-xl p-4 shadow-lg backdrop-blur-sm",
                    icon: "text-2xl mt-0.5 shrink-0",
                    title: "font-semibold text-red-800 dark:text-red-200 text-sm",
                    description: "text-xs text-red-700/70 dark:text-red-300/70 mt-0.5",
                },
            })
            return
        }

        setSaving(true)

        try {
            const res = await fetch("/api/prices", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ slug, [field]: numValue }),
            })

            if (res.ok) {
                setPricing((prev) => {
                    if (!prev) return prev
                    return {
                        ...prev,
                        [slug]: { ...prev[slug], [field]: numValue },
                    }
                })
                setEditingField(null)
                toast("Price updated!", {
                    icon: "✓",
                    description: `${FIELD_LABEL[field]} set to $${numValue}`,
                    duration: 3000,
                    unstyled: true,
                    classNames: {
                        toast: "w-full flex items-start gap-3 bg-green-500/10 border border-green-200/60 dark:border-green-500/20 rounded-xl p-4 shadow-lg backdrop-blur-sm",
                        icon: "text-2xl mt-0.5 shrink-0",
                        title: "font-semibold text-green-800 dark:text-green-200 text-sm",
                        description: "text-xs text-green-700/70 dark:text-green-300/70 mt-0.5",
                    },
                })
            }
        } catch {
            toast("Failed to update", {
                icon: "⚠️",
                duration: 3000,
                unstyled: true,
                classNames: {
                    toast: "w-full flex items-start gap-3 bg-red-500/10 border border-red-200/60 dark:border-red-500/20 rounded-xl p-4 shadow-lg backdrop-blur-sm",
                    icon: "text-2xl mt-0.5 shrink-0",
                    title: "font-semibold text-red-800 dark:text-red-200 text-sm",
                },
            })
        } finally {
            setSaving(false)
        }
    }

    const house = houses.find((h) => h.slug === selected)
    const housePricing = pricing?.[selected]

    if (!loading && !pricing) return null

    const edit: EditState = {
        field: editingField,
        value: editValue,
        saving,
        onEdit: (field, current) => {
            setEditingField(field)
            setEditValue(String(current))
        },
        onChange: setEditValue,
        onSave: (field) => handleSave(selected, field),
        onCancel: () => setEditingField(null),
    }

    return (
        <div className="bg-card rounded-2xl border border-border p-5 sm:p-6">
            {/* Header: the title, and the house switch beside it (under it on a phone) */}
            <div className="flex flex-wrap items-center justify-between gap-4">
                <button
                    type="button"
                    onClick={() => setOpen((o) => !o)}
                    aria-expanded={open}
                    aria-controls="pricing-body"
                    className="flex-1 min-w-[220px] flex items-center gap-3 text-left"
                >
                    <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                        <DollarSign className="h-5 w-5 text-primary" />
                    </div>
                    <div className="min-w-0">
                        <h2 className="text-base font-semibold text-foreground">Pricing</h2>
                        <p className="text-xs text-muted-foreground">Update rates for each property</p>
                    </div>
                    <ChevronDown
                        aria-hidden="true"
                        className={`m-chevron ml-auto h-4 w-4 shrink-0 text-muted-foreground ${open ? "rotate-180" : ""}`}
                    />
                </button>
                {open && (
                <SegmentedControl
                    className="w-full sm:w-[300px]"
                    itemClassName="flex-1 px-4 whitespace-nowrap"
                    options={houses.map((h) => ({ id: h.slug, label: h.name }))}
                    value={selected}
                    onChange={pickHouse}
                />
                )}
            </div>

            {open && (
            <div id="pricing-body" className="m-rise mt-5">
            {loading ? (
                <div className="flex flex-col gap-3" aria-label="Loading prices">
                    <Skeleton className="h-11 w-48 rounded-xl" />
                    <Skeleton className="h-[110px] rounded-2xl" />
                    <div className="grid grid-cols-3 gap-2 sm:gap-3">
                        <Skeleton className="h-[76px] rounded-2xl" />
                        <Skeleton className="h-[76px] rounded-2xl" />
                        <Skeleton className="h-[76px] rounded-2xl" />
                    </div>
                </div>
            ) : house && housePricing ? (
                // Keyed by house: switching slides the new house in from the side the switch moved toward
                <div key={selected} className={slideDir === "next" ? "m-in-next" : slideDir === "prev" ? "m-in-prev" : ""}>
                    <PricingHouse house={house} pricing={housePricing} edit={edit} />
                </div>
            ) : null}
            </div>
            )}
        </div>
    )
}

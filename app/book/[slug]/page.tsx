import { redirect } from "next/navigation"

// Booking happens on the house's own page now (components/stay/booking-flow.tsx).
// Links to this page still work: they open the booking there, with their dates and guests.
export default async function BookPage({
    params,
    searchParams,
}: {
    params: Promise<{ slug: string }>
    searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
    const { slug } = await params
    const given = await searchParams
    const q = new URLSearchParams()
    for (const name of ["checkIn", "checkOut", "guests"]) {
        const value = given[name]
        if (typeof value === "string") q.set(name, value)
    }
    q.set("book", "1")
    redirect(`/house/${encodeURIComponent(slug)}?${q}`)
}

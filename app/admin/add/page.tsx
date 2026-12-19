import { redirect } from "next/navigation"
import { houses } from "@/lib/houses"
import { NEW_BOOKING_HREF, addBookingHref, readBookingPrefill } from "@/lib/booking-prefill"

// Bookings are added on the Calendar now. Old links and bookmarks to Add
// booking land there with the form open, house and dates kept when given.
export default async function AdminAddBookingRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const params = await searchParams
    const search = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (typeof v === "string") search.set(k, v)
    const prefill = readBookingPrefill(search.toString(), houses.map((h) => h.slug))
    redirect(prefill ? addBookingHref(prefill.house, prefill.checkIn, prefill.checkOut) : NEW_BOOKING_HREF)
}

// Opening the Calendar's New booking form from a link, with the house and
// dates filled in: nights closed on Airbnb but not recorded here are usually a
// stay booked on WhatsApp or by phone, closed on Airbnb by hand so nobody else
// books it. (The Add booking page at /admin/add now redirects here.)

import { isCalendarDate } from "./booking-dates"

export const ADD_BOOKING_PATH = "/admin/calendar"
/** The Calendar with the New booking form open and no dates picked yet. */
export const NEW_BOOKING_HREF = `${ADD_BOOKING_PATH}?add=1`

/** The link that opens the New booking form for a house and stay. */
export function addBookingHref(house: string, checkIn: string, checkOut: string): string {
    const q = new URLSearchParams({ house, checkIn, checkOut })
    return `${ADD_BOOKING_PATH}?${q.toString()}`
}

/** What the New booking form fills in from the address; null unless the house is known and the dates make a stay. */
export function readBookingPrefill(search: string, houseSlugs: string[]): { house: string; checkIn: string; checkOut: string } | null {
    const q = new URLSearchParams(search)
    const house = q.get("house") ?? ""
    const checkIn = q.get("checkIn")
    const checkOut = q.get("checkOut")
    if (!houseSlugs.includes(house) || !isCalendarDate(checkIn) || !isCalendarDate(checkOut) || !(checkOut > checkIn)) return null
    return { house, checkIn, checkOut }
}

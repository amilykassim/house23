// Opening Add booking with the house and dates filled in, from the Calendar:
// nights closed on Airbnb but not recorded here are usually a stay booked on
// WhatsApp or by phone, closed on Airbnb by hand so nobody else books it.

import { isCalendarDate } from "./booking-dates"

export const ADD_BOOKING_PATH = "/admin/add"

/** The Add booking link for a house and stay. */
export function addBookingHref(house: string, checkIn: string, checkOut: string): string {
    const q = new URLSearchParams({ house, checkIn, checkOut })
    return `${ADD_BOOKING_PATH}?${q.toString()}`
}

/** What Add booking fills in from its address; null unless the house is known and the dates make a stay. */
export function readBookingPrefill(search: string, houseSlugs: string[]): { house: string; checkIn: string; checkOut: string } | null {
    const q = new URLSearchParams(search)
    const house = q.get("house") ?? ""
    const checkIn = q.get("checkIn")
    const checkOut = q.get("checkOut")
    if (!houseSlugs.includes(house) || !isCalendarDate(checkIn) || !isCalendarDate(checkOut) || !(checkOut > checkIn)) return null
    return { house, checkIn, checkOut }
}

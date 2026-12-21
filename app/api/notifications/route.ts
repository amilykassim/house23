import { NextRequest, NextResponse } from "next/server"
import { isAdminRequest } from "@/lib/admin-session"
import { listNotifications, markNotificationsRead } from "@/lib/store"
import { checksDue, runChecks } from "@/lib/notify"

export const dynamic = "force-dynamic"

// The bell in the back office header (admin only).
// GET: the newest notifications and the unread count. Asking also runs the
// checks (double bookings, Airbnb reading the calendar, check-ins and
// check-outs), at most once a minute; a failed check still lists what's saved.
// PATCH { ids: number[] } or { all: true }: mark read.

export async function GET(request: NextRequest) {
    if (!(await isAdminRequest(request))) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const now = Date.now()
    if (checksDue(now)) {
        try {
            await runChecks(now)
        } catch (error) {
            console.error("[notifications checks]", error)
        }
    }
    try {
        return NextResponse.json(await listNotifications())
    } catch (error) {
        console.error("[notifications GET]", error)
        return NextResponse.json({ error: "Notifications could not be loaded" }, { status: 500 })
    }
}

export async function PATCH(request: NextRequest) {
    if (!(await isAdminRequest(request))) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    let body: any
    try {
        body = await request.json()
    } catch {
        return NextResponse.json({ error: "The body must be JSON" }, { status: 400 })
    }
    const all = body?.all === true
    const ids = Array.isArray(body?.ids) ? body.ids : null
    if (!all && !(ids && ids.length > 0 && ids.length <= 100 && ids.every((id: unknown) => Number.isSafeInteger(id) && (id as number) > 0))) {
        return NextResponse.json({ error: "Send { all: true } or { ids: [...] } with up to 100 notification ids" }, { status: 400 })
    }
    try {
        const changed = await markNotificationsRead(all ? "all" : ids)
        return NextResponse.json({ ok: true, changed })
    } catch (error) {
        console.error("[notifications PATCH]", error)
        return NextResponse.json({ error: "Notifications could not be marked read" }, { status: 500 })
    }
}

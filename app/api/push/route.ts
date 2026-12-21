import { NextRequest, NextResponse } from "next/server"
import { isAdminRequest } from "@/lib/admin-session"
import { deletePushSubscription, savePushSubscription } from "@/lib/store"
import { getVapidKeys } from "@/lib/push"

export const dynamic = "force-dynamic"

// Push alerts on this device (admin only).
// GET: the public key a browser subscribes with.
// POST { endpoint, keys: { p256dh, auth } }: save this device (again: updated).
// DELETE { endpoint }: forget it.

const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 })
const text = (v: unknown, max: number) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null)

export async function GET(request: NextRequest) {
    if (!(await isAdminRequest(request))) return unauthorized()
    try {
        return NextResponse.json({ publicKey: (await getVapidKeys()).publicKey })
    } catch (error) {
        console.error("[push GET]", error)
        return NextResponse.json({ error: "Push alerts aren't available" }, { status: 500 })
    }
}

async function readBody(request: NextRequest): Promise<any> {
    try {
        return await request.json()
    } catch {
        return null
    }
}

export async function POST(request: NextRequest) {
    if (!(await isAdminRequest(request))) return unauthorized()
    const body = await readBody(request)
    const endpoint = text(body?.endpoint, 2000)
    const p256dh = text(body?.keys?.p256dh, 200)
    const auth = text(body?.keys?.auth, 100)
    if (!endpoint || !/^https:\/\//.test(endpoint) || !p256dh || !auth) {
        return NextResponse.json({ error: "Send the browser's push subscription: { endpoint, keys: { p256dh, auth } }" }, { status: 400 })
    }
    try {
        await savePushSubscription({ endpoint, p256dh, auth, userAgent: (request.headers.get("user-agent") ?? "").slice(0, 200) })
        return NextResponse.json({ ok: true })
    } catch (error) {
        console.error("[push POST]", error)
        return NextResponse.json({ error: "This device couldn't be saved" }, { status: 500 })
    }
}

export async function DELETE(request: NextRequest) {
    if (!(await isAdminRequest(request))) return unauthorized()
    const endpoint = text((await readBody(request))?.endpoint, 2000)
    if (!endpoint) return NextResponse.json({ error: "Send { endpoint }" }, { status: 400 })
    try {
        return NextResponse.json({ ok: true, removed: await deletePushSubscription(endpoint) })
    } catch (error) {
        console.error("[push DELETE]", error)
        return NextResponse.json({ error: "This device couldn't be removed" }, { status: 500 })
    }
}

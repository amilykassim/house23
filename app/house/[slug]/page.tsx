import { notFound } from "next/navigation"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { HouseView } from "@/components/stay/house-view"
import { getHouseBySlug, getAllHouseSlugs } from "@/lib/houses"
import { getOrderedPhotos } from "@/lib/photo-order"
import type { Metadata } from "next"


interface HousePageProps {
    params: Promise<{ slug: string }>
}

export async function generateStaticParams() {
    return getAllHouseSlugs().map((slug) => ({ slug }))
}

export async function generateMetadata({ params }: HousePageProps): Promise<Metadata> {
    const { slug } = await params
    const house = getHouseBySlug(slug)
    if (!house) return { title: "House Not Found" }
    return {
        title: `Velstays - Vacation Home in Kigali`,
        description: house.tagline,
        icons: {
            icon: [
                {
                    url: '/icon-light-32x32.png',
                    media: '(prefers-color-scheme: light)',
                },
                {
                    url: '/icon-dark-32x32.png',
                    media: '(prefers-color-scheme: dark)',
                },
                {
                    url: '/icon.svg',
                    type: 'image/svg+xml',
                },
            ],
            apple: '/apple-icon.png',
        },
    }
}

export default async function HousePage({ params }: HousePageProps) {
    const { slug } = await params
    const house = getHouseBySlug(slug)

    if (!house) {
        notFound()
    }

    const { allPhotos } = await getOrderedPhotos(house)

    return (
        <main className="min-h-screen">
            {/* On a phone the photo goes to the top of the screen, with its own way back */}
            <div className="hidden min-[900px]:block">
                <Header />
            </div>
            <HouseView key={house.slug} house={house} photos={allPhotos} />
            {/* room for the booking bar at the foot of a phone */}
            <div className="bg-muted dark:bg-card pb-32 min-[900px]:pb-0">
                <Footer />
            </div>
        </main>
    )
}

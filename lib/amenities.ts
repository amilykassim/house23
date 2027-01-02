// What the houses offer, as listed on their pages.

export interface AmenityCategory {
  name: string
  items: string[]
}

/** The list of things a house does not have; shown struck through and never counted. */
export const NOT_INCLUDED = "Not included"

const amenityCategories: AmenityCategory[] = [
  {
    name: "Bathroom",
    items: [
      "Hair dryer",
      "Cleaning products",
      "Body soap",
      "Bidet",
      "Hot water",
      "Shower gel",
    ],
  },
  {
    name: "Bedroom and Laundry",
    items: [
      "Essentials",
      "Towels, bed sheets, soap, and toilet paper",
      "Hangers",
      "Bed linens",
      "Extra pillows and blankets",
      "Room-darkening shades",
      "Iron",
      "Drying rack for clothing",
      "Mosquito net",
      "Clothing storage",
    ],
  },
  {
    name: "Entertainment",
    items: [
      "55\" Smart TV",
      "Books and reading material",
    ],
  },
  {
    name: "Kitchen & Dining",
    items: [
      "Space where guests can cook their own meals",
      "Refrigerator",
      "Microwave",
      "Cooking basics",
      "Pots and pans, oil, salt and pepper",
      "Dishes and silverware",
      "Bowls, chopsticks, plates, cups, etc.",
      "Freezer",
      "Stove",
      "Oven",
      "Water dispenser (hot, cold & warm)",
      "Coffee maker",
      "Wine glasses",
      "Trash compactor",
      "Coffee",
    ],
  },
  {
    name: "Family",
    items: [
      "Board games",
    ],
  },
  {
    name: "Internet and office",
    items: [
      "WiFi",
      "Dedicated workspace",
    ],
  },
  {
    name: "Location features",
    items: [
      "Private entrance",
    ],
  },
  {
    name: "Outdoor",
    items: [
      "Backyard",
      "An open space on the property usually covered in grass",
    ],
  },
  {
    name: "Parking and facilities",
    items: [
      "Free driveway parking on premises – 2 spaces",
      "Free street parking",
    ],
  },
  {
    name: "Services",
    items: [
      "Pets allowed",
      "Luggage dropoff allowed",
      "Smoking allowed outside",
      "Long term stays allowed",
      "Self check-in",
      "Housekeeping available from 7:00 AM to 6:00 PM, every day - available at extra cost",
    ],
  },
  {
    name: "Not included",
    items: [
      "Washer",
      "Dryer",
      "Air conditioning",
      "Smoke alarm",
      "Carbon monoxide alarm",
      "Heating",
    ],
  },
]

/** House 22 has a game room where House 23 has a workspace. */
export function amenitiesFor(slug: string): AmenityCategory[] {
  if (slug !== "house-22") return amenityCategories
  return amenityCategories.map((cat) =>
    cat.name === "Internet and office"
      ? { name: "Internet and entertainment", items: cat.items.map((i) => (i === "Dedicated workspace" ? "Game Room" : i)) }
      : cat
  )
}

export const amenityCount = (slug: string) =>
  amenitiesFor(slug).reduce((n, cat) => (cat.name === NOT_INCLUDED ? n : n + cat.items.length), 0)

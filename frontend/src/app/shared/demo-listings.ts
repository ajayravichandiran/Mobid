
export interface DemoListing {
  id: string;
  title: string;
  description: string;
  category: string;
  condition: string;
  startingPrice: number;
  minIncrement: number;
  durationHours: number;
  image: string;
}

export function getDemoListings(): DemoListing[] {
  try {
    const saved = JSON.parse(
      localStorage.getItem('bidmob_demo_listings') || '[]'
    );

    if (!Array.isArray(saved)) return [];

    return saved.filter(
      item =>
        item &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        typeof item.image === 'string'
    );
  } catch {
    return [];
  }
}

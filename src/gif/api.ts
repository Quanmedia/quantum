// GIPHY API integration for GIF search & trending
// Free API key: https://developers.giphy.com/dashboard/
const GIPHY_API_KEY = "SlQGJnyMCqZk22QIVNVK94YZpJjdfqv4";

const BASE = "https://api.giphy.com/v1/gifs";

export type GifItem = {
  id: string;
  title: string;
  previewUrl: string; // small preview for picker grid
  url: string; // full GIF to send/display
  width: number;
  height: number;
};

function parseResults(data: any[]): GifItem[] {
  return data
    .filter((g: any) => g.images?.fixed_height_small?.url && g.images?.fixed_height?.url)
    .map((g: any) => ({
      id: g.id,
      title: g.title || "",
      previewUrl: g.images.fixed_height_small.url,
      url: g.images.fixed_height.url,
      width: parseInt(g.images.fixed_height.width, 10) || 200,
      height: parseInt(g.images.fixed_height.height, 10) || 200,
    }));
}

export async function searchGifs(query: string, limit = 25): Promise<GifItem[]> {
  const params = new URLSearchParams({
    api_key: GIPHY_API_KEY,
    q: query,
    limit: String(limit),
    rating: "g",
    lang: "pl",
  });
  const res = await fetch(`${BASE}/search?${params}`);
  if (!res.ok) throw new Error(`GIPHY API error: ${res.status}`);
  const json = await res.json();
  return parseResults(json.data || []);
}

export async function trendingGifs(limit = 25): Promise<GifItem[]> {
  const params = new URLSearchParams({
    api_key: GIPHY_API_KEY,
    limit: String(limit),
    rating: "g",
  });
  const res = await fetch(`${BASE}/trending?${params}`);
  if (!res.ok) throw new Error(`GIPHY API error: ${res.status}`);
  const json = await res.json();
  return parseResults(json.data || []);
}

// --- GIF message format helpers ---

const GIF_PATTERN = /^\[gif\](https?:\/\/.+)\[\/gif\]$/;

export function formatGifMessage(url: string): string {
  return `[gif]${url}[/gif]`;
}

export function parseGifMessage(text: string): string | null {
  const match = text.match(GIF_PATTERN);
  return match ? match[1] : null;
}

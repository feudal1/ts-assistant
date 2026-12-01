export type MechVideoItem = {
  bvid: string;
  title: string;
  author: string;
  durationSec: number;
  cover?: string;
  pubdate: number;
  play: number;
  videoReview: number;
  favorites: number;
  review: number;
  tag?: string;
  typename?: string;
  mid?: number;
};

export type MechVideoLatestResponse = {
  ok?: boolean;
  message?: string;
  keyword?: string;
  baseKeyword?: string;
  pages?: number;
  videos?: MechVideoItem[];
  fetchedAt?: string;
  cached?: boolean;
  stale?: boolean;
  cacheAgeSec?: number;
  warning?: string;
};

export async function fetchMechLatestVideos(options: { q?: string; pages?: number; refresh?: boolean } = {}): Promise<MechVideoLatestResponse> {
  const params = new URLSearchParams();
  if (options.q?.trim()) params.set("q", options.q.trim());
  if (options.pages) params.set("pages", String(options.pages));
  if (options.refresh) params.set("refresh", "1");
  const res = await fetch(`/api/mech-video-watch/latest?${params.toString()}`);
  return (await res.json()) as MechVideoLatestResponse;
}

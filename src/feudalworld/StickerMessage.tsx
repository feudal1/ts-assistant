import stickers from "../../public/feudalworld-stickers/catalog.json";

// Keep transport markers internal; only known local assets can become images.
export function stickerText(text: string, sticker?: string) {
  return text + ((stickers.some(item => item.id === sticker) || /^qq_[a-f0-9]{20}$/.test(sticker || "")) ? ` [sticker:${sticker}]` : "");
}
export function StickerMessage({ text }: { text: string }) {
  const match = !text.startsWith("你：") && text.match(/ \[sticker:([a-z0-9_]+)\]$/);
  const sticker = match && (stickers.find(item => item.id === match[1]) || (/^qq_[a-f0-9]{20}$/.test(match[1]) ? { id: match[1], label: "QQ学习表情" } : undefined));
  const src = sticker && (sticker.id.startsWith("qq_") ? `/api/endfield/qq-sticker?id=${sticker.id}` : `${import.meta.env.BASE_URL}feudalworld-stickers/${sticker.id}.gif`);
  return <>{sticker ? text.slice(0, -match[0].length) : text}{sticker && <img src={src || undefined} alt={`${sticker.label} · 二次元表情包`} loading="lazy" style={{ display: "block", width: 140, maxWidth: "100%", maxHeight: 140, objectFit: "contain", borderRadius: 8, marginTop: 6 }} onError={event => { event.currentTarget.style.display = "none"; }} />}</>;
}

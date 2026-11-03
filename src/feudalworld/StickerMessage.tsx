import stickers from "../../public/feudalworld-stickers/catalog.json";

// Keep transport markers internal; only known local assets can become images.
export function stickerText(text: string, sticker?: string) {
  return text + (stickers.some(item => item.id === sticker) ? ` [sticker:${sticker}]` : "");
}
export function StickerMessage({ text }: { text: string }) {
  const match = !text.startsWith("你：") && text.match(/ \[sticker:([a-z]+)\]$/);
  const sticker = match && stickers.find(item => item.id === match[1]);
  return <>{sticker ? text.slice(0, -match[0].length) : text}{sticker && <img src={`${import.meta.env.BASE_URL}feudalworld-stickers/${sticker.id}.gif`} alt={`${sticker.label} · 二次元表情包`} loading="lazy" style={{ display: "block", width: 140, maxWidth: "100%", maxHeight: 140, objectFit: "contain", borderRadius: 8, marginTop: 6 }} onError={event => { event.currentTarget.style.display = "none"; }} />}</>;
}

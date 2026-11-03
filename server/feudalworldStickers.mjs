import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const builtins = JSON.parse(readFileSync(new URL('../public/feudalworld-stickers/catalog.json', import.meta.url), 'utf8'));
const root = process.env.QQ_LEARNING_HOME || 'C:/my_data/feudalworld/qq-learning';
export function availableStickers(limit = 60) {
  let learned = [];
  try {
    const data = JSON.parse(readFileSync(path.join(root, 'catalog.json'), 'utf8'));
    if (Array.isArray(data)) learned = data.filter(item => /^qq_[a-f0-9]{20}$/.test(item?.id) && /^[a-f0-9]{64}\.(gif|png|jpg|webp)$/.test(item?.file) && item?.label?.isSticker === true).slice(-limit)
      .map(item => ({ id: item.id, file: item.file, label: [item.label.emotion, item.label.meaning, item.label.useWhen].filter(Boolean).join('；').slice(0, 160) }));
  } catch { /* Collector may not be installed, logged in, or finished labeling. */ }
  return [...builtins, ...learned];
}

export function learnedConversationStyle() {
  try {
    const files = readdirSync(root).filter(file => /^study-\d{4}-\d{2}-\d{2}\.json$/.test(file)).sort().slice(-3);
    return files.flatMap(file => {
      const data = JSON.parse(readFileSync(path.join(root, file), 'utf8'));
      return Array.isArray(data.patterns) ? data.patterns.slice(0, 8) : [];
    }).map(p => ['situation', 'strategy', 'tone', 'stickerUse'].map(key => String(p?.[key] || '').slice(0, 160)).join('：')).join('\n').slice(0, 2500);
  } catch { return ''; }
}

export function handleLearnedSticker(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/api/endfield/qq-sticker' || req.method !== 'GET') return false;
  const item = availableStickers(Number.MAX_SAFE_INTEGER).find(item => item.id === url.searchParams.get('id') && item.file);
  try {
    if (!item) throw new Error('Unknown sticker');
    const bytes = readFileSync(path.join(root, 'images', item.file));
    const mime = { '.gif': 'image/gif', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' }[path.extname(item.file)];
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    res.end(bytes);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('表情包不存在');
  }
  return true;
}

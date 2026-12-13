import type { SearchAdapter, SearchItem, SearchRequest } from './types.js';

interface CatalogEntry {
  item_id: string;
  title: string;
  category: string;
  brand: string;
  shop_id: string;
  price: number;
  attributes: Record<string, unknown>;
}

export const DEMO_CATALOG: readonly CatalogEntry[] = [
  {
    item_id: 'sku_16p',
    title: 'Apple iPhone 16 Pro 256G 钛金属',
    category: '手机',
    brand: 'Apple',
    shop_id: 'shop_official',
    price: 7999,
    attributes: { color: '钛金属', storage: '256G' },
  },
  {
    item_id: 'sku_16',
    title: 'Apple iPhone 16 128G',
    category: '手机',
    brand: 'Apple',
    shop_id: 'shop_official',
    price: 5999,
    attributes: { storage: '128G' },
  },
  {
    item_id: 'sku_15p',
    title: 'Apple iPhone 15 Pro 256G',
    category: '手机',
    brand: 'Apple',
    shop_id: 'shop_official',
    price: 6499,
    attributes: { storage: '256G' },
  },
  {
    item_id: 'sku_case_16p',
    title: 'iPhone 16 Pro 透明保护壳',
    category: '配件',
    brand: 'Generic',
    shop_id: 'shop_accessory',
    price: 29,
    attributes: { compatible: 'iPhone 16 Pro' },
  },
  {
    item_id: 'sku_charger',
    title: 'USB-C 30W 快充充电器',
    category: '配件',
    brand: 'Anker',
    shop_id: 'shop_accessory',
    price: 129,
    attributes: { power: '30W' },
  },
  {
    item_id: 'sku_macbook',
    title: 'Apple MacBook Air 13 英寸 M3',
    category: '电脑',
    brand: 'Apple',
    shop_id: 'shop_official',
    price: 8999,
    attributes: { chip: 'M3' },
  },
  {
    item_id: 'sku_airpods',
    title: 'Apple AirPods Pro 2',
    category: '音频',
    brand: 'Apple',
    shop_id: 'shop_official',
    price: 1899,
    attributes: { anc: true },
  },
  {
    item_id: 'sku_book_ts',
    title: 'TypeScript 高级编程',
    category: '图书',
    brand: 'OReilly',
    shop_id: 'shop_books',
    price: 99,
    attributes: { language: 'zh-CN' },
  },
  {
    item_id: 'sku_shoe',
    title: '轻量跑步鞋',
    category: '运动',
    brand: 'Pacer',
    shop_id: 'shop_sports',
    price: 399,
    attributes: { size: '42' },
  },
  {
    item_id: 'sku_tea',
    title: '高山乌龙茶 250g',
    category: '食品',
    brand: 'TeaHouse',
    shop_id: 'shop_food',
    price: 88,
    attributes: { origin: '台湾' },
  },
];

function tokenize(query: string): string[] {
  return query
    .normalize('NFKC')
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

export function demoAdapter(): SearchAdapter {
  return {
    async search(request: SearchRequest) {
      const tokens = tokenize(request.query);
      const excluded = new Set(request.exclude_item_ids);
      const scored = DEMO_CATALOG.filter((item) => !excluded.has(item.item_id)).map((item) => {
        const haystack = `${item.title} ${item.category} ${item.brand}`
          .normalize('NFKC')
          .toLowerCase();
        let score = 0;
        for (const token of tokens) {
          if (haystack.includes(token)) score += token.length;
        }
        const categoryFilter = request.filters.category;
        const matchesCategory =
          !categoryFilter || categoryFilter.length === 0 || categoryFilter.includes(item.category);
        return { item, score, matchesCategory };
      });
      const filtered = scored
        .filter((entry) => entry.matchesCategory && (tokens.length === 0 || entry.score > 0))
        .sort((a, b) => b.score - a.score || a.item.item_id.localeCompare(b.item.item_id));

      const sliced = filtered.slice(request.offset, request.offset + request.top_k);
      const items: SearchItem[] = sliced.map((entry, index) => ({
        item_id: entry.item.item_id,
        title: entry.item.title,
        score: entry.score,
        rank: request.offset + index + 1,
        category: entry.item.category,
        brand: entry.item.brand,
        shop_id: entry.item.shop_id,
        price: entry.item.price,
        image_url: `https://demo.rulepilot.local/${entry.item.item_id}.png`,
        attributes: { ...entry.item.attributes },
        raw: { source: 'demo', ...entry.item },
      }));

      return { total: filtered.length, took_ms: 0, items };
    },
    async resolveItemIds(ids: string[]) {
      const wanted = new Set(ids);
      return DEMO_CATALOG.filter((entry) => wanted.has(entry.item_id)).map((entry, index) => ({
        item_id: entry.item_id,
        title: entry.title,
        score: 0,
        rank: index + 1,
        category: entry.category,
        brand: entry.brand,
        shop_id: entry.shop_id,
        price: entry.price,
        image_url: `https://demo.rulepilot.local/${entry.item_id}.png`,
        attributes: { ...entry.attributes },
        raw: { source: 'demo', ...entry },
      }));
    },
  };
}

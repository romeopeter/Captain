import type { StoryService } from '@cpt/bridge-2cms';
import type { CommerceServices } from '@cpt/commerce';
import type { ContentSchemaService, EntryService } from '@cpt/content';
import type { Captain, PublicMedia } from '@cpt/core';
import { gradientPng } from './png.ts';

export interface SeedReport {
  content: 'seeded' | 'skipped' | 'inactive';
  commerce: 'seeded' | 'skipped' | 'inactive';
  stories: number;
}

type Log = (message: string) => void;

/** Demo prices per product in minor units; currencies the store does not enable are skipped. */
const PRODUCTS = [
  {
    title: 'Adire Indigo Scarf',
    description: 'Hand-dyed cotton scarf, resist-patterned in Abeokuta.',
    colors: ['#1e2a78', '#4f6bd8'],
    options: [],
    variants: [
      {
        sku: 'SCARF-ADIRE',
        title: 'One size',
        options: {},
        stock: 24,
        prices: { NGN: 1_850_000, USD: 2_400, GBP: 1_900 },
      },
    ],
  },
  {
    title: 'Kente Weave Tee',
    description: 'Organic cotton tee with a woven kente-inspired panel.',
    colors: ['#a35b00', '#f5c242'],
    options: [{ name: 'Size', values: ['S', 'M', 'L'] }],
    variants: [
      {
        sku: 'TEE-KENTE-S',
        title: 'S',
        options: { Size: 'S' },
        stock: 10,
        prices: { NGN: 1_200_000, USD: 1_600, GBP: 1_300 },
      },
      {
        sku: 'TEE-KENTE-M',
        title: 'M',
        options: { Size: 'M' },
        stock: 14,
        prices: { NGN: 1_200_000, USD: 1_600, GBP: 1_300 },
      },
      {
        sku: 'TEE-KENTE-L',
        title: 'L',
        options: { Size: 'L' },
        stock: 6,
        prices: { NGN: 1_300_000, USD: 1_700, GBP: 1_400 },
      },
    ],
  },
  {
    title: 'Aso-oke Tote Bag',
    description: 'Hand-loomed aso-oke tote with leather handles.',
    colors: ['#4e342e', '#c08457'],
    options: [],
    variants: [
      {
        sku: 'TOTE-ASOOKE',
        title: 'Standard',
        options: {},
        stock: 3,
        prices: { NGN: 3_400_000, USD: 4_500, GBP: 3_600 },
      },
    ],
  },
  {
    title: 'Dye Pattern Guide (PDF)',
    description: 'A digital guide to twenty classic adire patterns.',
    colors: ['#0f766e', '#99f6e4'],
    options: [],
    variants: [
      {
        sku: 'GUIDE-PDF',
        title: 'Digital',
        options: {},
        stock: null,
        prices: { NGN: 500_000, USD: 900, GBP: 700 },
      },
    ],
  },
] as const;

const SHIPPING = [
  { name: 'Standard delivery', prices: { NGN: 250_000, USD: 800, GBP: 600 } },
  { name: 'Express delivery', prices: { NGN: 600_000, USD: 1_800, GBP: 1_400 } },
];

/**
 * Seeds a realistic demo for whichever modules are active: content model and entries, catalogue
 * with images and stock, shipping, a discount code and, in 2cMS mode, published product stories.
 * Idempotent: each module is seeded once (detected by the demo's own marker records).
 */
export async function seedDemo(captain: Captain, log: Log = () => undefined): Promise<SeedReport> {
  const services = captain.ctx.services;
  const active = new Set(captain.modules);
  const report: SeedReport = { content: 'inactive', commerce: 'inactive', stories: 0 };
  const images = new Map<string, PublicMedia>();
  const image = async (name: string, colors: readonly [string, string], alt: string) => {
    let media = images.get(name);
    if (media === undefined) {
      media = await captain.ctx.media.upload({
        filename: `${name}.png`,
        body: gradientPng(1200, 900, colors[0], colors[1]),
        contentType: 'image/png',
        alt,
      });
      images.set(name, media);
    }
    return media;
  };

  const productIds: string[] = [];
  if (active.has('commerce')) {
    const catalog = services.resolve('commerce.catalog') as CommerceServices['catalog'];
    const currencies = catalog.options.currencies;
    const existing = await catalog.list({ page: 1, pageSize: 50, q: 'Adire Indigo Scarf' });
    if (existing.items.length > 0) {
      report.commerce = 'skipped';
      productIds.push(
        ...(await catalog.list({ page: 1, pageSize: 50 })).items.map((product) => product.id),
      );
    } else {
      const pick = (prices: Record<string, number>) =>
        currencies
          .filter((code) => prices[code] !== undefined)
          .map((currency) => ({ currency, amount: prices[currency] as number }));
      for (const product of PRODUCTS) {
        const media = await image(
          product.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          product.colors,
          product.title,
        );
        const created = await catalog.create({
          title: product.title,
          description: product.description,
          status: 'published',
          options: product.options.map((option) => ({
            name: option.name,
            values: [...option.values],
          })),
          thumbnailId: media.id,
          imageIds: [media.id],
          variants: product.variants.map((variant) => ({
            sku: variant.sku,
            title: variant.title,
            options: { ...variant.options },
            manageInventory: variant.stock !== null,
            ...(variant.stock === null ? {} : { stockedQuantity: variant.stock }),
            prices: pick(variant.prices),
          })),
        });
        productIds.push(created.id);
      }
      const shipping = services.resolve('commerce.shipping') as CommerceServices['shipping'];
      for (const option of SHIPPING) {
        await shipping.create({
          name: option.name,
          prices: Object.fromEntries(pick(option.prices).map((p) => [p.currency, p.amount])),
        });
      }
      const discounts = services.resolve('commerce.discounts') as CommerceServices['discounts'];
      await discounts.create({ code: 'WELCOME10', type: 'percentage', value: 10 });
      report.commerce = 'seeded';
      log(
        `commerce: ${PRODUCTS.length} products in ${currencies.join(', ')}, ${SHIPPING.length} shipping options, discount WELCOME10`,
      );
    }
  }

  const bridge = active.has('bridge-2cms');
  if (active.has('content')) {
    const schema = services.resolve('content.schema') as ContentSchemaService;
    const entries = services.resolve('content.entries') as EntryService;
    if ((await schema.listTypes()).some((type) => type.apiId === 'article')) {
      report.content = 'skipped';
    } else {
      await seedContentModel(schema, bridge);
      const cover = await image('dye-pits', ['#1e2a78', '#7c93f0'], 'Indigo dye pits in Abeokuta');
      const [amaka, tunde] = [
        await entries.create('author', {
          name: 'Amaka Okafor',
          bio: 'Textile historian and adire collector.',
        }),
        await entries.create('author', {
          name: 'Tunde Bello',
          bio: 'Writes about West African craft and design.',
        }),
      ];
      const articles = [
        { title: 'The craft of adire', category: 'stories', author: amaka?.id, publish: true },
        {
          title: 'Caring for hand-dyed fabric',
          category: 'guides',
          author: tunde?.id,
          publish: true,
        },
        {
          title: 'Pop-up market in Lagos this weekend',
          category: 'news',
          author: amaka?.id,
          publish: false,
        },
      ];
      for (const article of articles) {
        const slug = article.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const created = await entries.create('article', {
          title: article.title,
          slug,
          excerpt: `${article.title}: notes from the dye pits of Abeokuta to your wardrobe.`,
          cover: cover.id,
          body: `<p>${article.title}. Indigo is patience made visible: every pattern is resisted by hand before the cloth meets the dye.</p>`,
          author: article.author,
          category: article.category,
          seo: { metaTitle: article.title },
          blocks: [
            {
              __component: 'blocks.hero',
              heading: article.title,
              subheading: 'From the Captain demo',
              image: cover.id,
            },
            {
              __component: 'blocks.cta',
              label: 'Shop the collection',
              url: 'https://example.com/shop',
            },
            ...(bridge && productIds.length > 1
              ? [
                  {
                    __component: 'blocks.product-grid',
                    heading: 'Featured in this story',
                    products: productIds.slice(0, 2),
                  },
                ]
              : []),
          ],
        });
        if (article.publish && created) await entries.publish('article', created.id);
      }
      const home = await entries.upsertSingle('home-page', {
        headline: 'Welcome to the Captain demo store',
        intro: 'Content and commerce from one API.',
        ...(bridge ? { featuredProducts: productIds.slice(0, 3) } : {}),
      });
      await entries.publish('home-page', home.id);
      report.content = 'seeded';
      log(`content: authors, ${articles.length} articles (one draft), home page`);
    }
  }

  if (bridge && report.commerce === 'seeded') {
    await captain.ctx.events.drain();
    const stories = services.resolve('bridge.stories') as StoryService;
    const entries = services.resolve('content.entries') as EntryService;
    for (const [index, productId] of productIds.slice(0, 2).entries()) {
      const story = await stories.get(productId);
      if (story === null) continue;
      await entries.update('product-story', story.id, {
        summary: PRODUCTS[index]?.description ?? null,
        body: `<p>${PRODUCTS[index]?.title}: made by hand, one piece at a time.</p>`,
      });
      await entries.publish('product-story', story.id);
      report.stories++;
    }
    log(`bridge: published ${report.stories} product stories (see /store/products?expand=content)`);
  }
  return report;
}

async function seedContentModel(schema: ContentSchemaService, bridge: boolean): Promise<void> {
  await schema.createComponent({
    uid: 'shared.seo',
    displayName: 'SEO',
    fields: [
      { name: 'metaTitle', type: 'text', maxLength: 70 },
      { name: 'metaDescription', type: 'text', multiline: true, maxLength: 160 },
    ],
  });
  await schema.createComponent({
    uid: 'blocks.hero',
    displayName: 'Hero',
    fields: [
      { name: 'heading', type: 'text', required: true },
      { name: 'subheading', type: 'text' },
      { name: 'image', type: 'media', allowedTypes: ['image'] },
    ],
  });
  await schema.createComponent({
    uid: 'blocks.rich-text',
    displayName: 'Rich text',
    fields: [{ name: 'body', type: 'richtext' }],
  });
  await schema.createComponent({
    uid: 'blocks.cta',
    displayName: 'Call to action',
    fields: [
      { name: 'label', type: 'text', required: true },
      { name: 'url', type: 'text', format: 'url' },
    ],
  });
  if (bridge) {
    await schema.createComponent({
      uid: 'blocks.product-grid',
      displayName: 'Product grid',
      fields: [
        { name: 'heading', type: 'text' },
        { name: 'products', type: 'product-picker', multiple: true, max: 8 },
      ],
    });
  }
  const blocks = [
    'blocks.hero',
    'blocks.rich-text',
    'blocks.cta',
    ...(bridge ? ['blocks.product-grid'] : []),
  ];
  await schema.createType({
    apiId: 'author',
    pluralApiId: 'authors',
    displayName: 'Author',
    options: { draftAndPublish: false },
    fields: [
      { name: 'name', type: 'text', required: true, unique: true, maxLength: 100 },
      { name: 'bio', type: 'text', multiline: true },
      { name: 'avatar', type: 'media', allowedTypes: ['image'] },
    ],
  });
  await schema.createType({
    apiId: 'article',
    pluralApiId: 'articles',
    displayName: 'Article',
    options: { draftAndPublish: true, localized: true },
    fields: [
      { name: 'title', type: 'text', required: true, maxLength: 200 },
      { name: 'slug', type: 'text', format: 'slug', unique: true, maxLength: 120 },
      { name: 'excerpt', type: 'text', multiline: true, maxLength: 300 },
      { name: 'cover', type: 'media', allowedTypes: ['image'] },
      { name: 'body', type: 'richtext' },
      { name: 'author', type: 'relation', target: 'author' },
      { name: 'category', type: 'enumeration', values: ['news', 'guides', 'stories'] },
      { name: 'seo', type: 'component', component: 'shared.seo' },
      { name: 'blocks', type: 'dynamiczone', components: blocks },
    ],
  });
  await schema.createType({
    apiId: 'home-page',
    displayName: 'Home page',
    kind: 'single',
    options: { draftAndPublish: true },
    fields: [
      { name: 'headline', type: 'text', required: true },
      { name: 'intro', type: 'text', multiline: true },
      { name: 'blocks', type: 'dynamiczone', components: blocks },
      ...(bridge
        ? [{ name: 'featuredProducts', type: 'product-picker', multiple: true, max: 12 }]
        : []),
    ],
  });
}

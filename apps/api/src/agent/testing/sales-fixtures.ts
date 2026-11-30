import type {
  MockItemFixture,
  MockOfferFixture,
} from '../../connectors/mock/mock-fixtures.js';

/**
 * Fictional per-pack catalogs for the sales packs (eval only): one item with
 * an in-stock and a sold-out offer. Names and prices are invented.
 */
export const SALES_FIXTURE_SPECS = {
  'home-appliances': [
    'Refrigerator Zeta',
    'White, 300 L',
    'Silver, 300 L',
    '410.00',
    '430.00',
  ],
  'auto-sales': [
    'Sedan Voltrix',
    'Standard trim',
    'Premium trim',
    '12500.00',
    '14800.00',
  ],
  'real-estate': [
    'Apartment Lumix',
    '2 rooms, 54 m2',
    '3 rooms, 72 m2',
    '54000.00',
    '71000.00',
  ],
  services: [
    'Cleaning Brisa',
    'Standard visit',
    'Deep visit',
    '35.00',
    '60.00',
  ],
  furniture: ['Sofa Karo', 'Grey fabric', 'Green fabric', '520.00', '560.00'],
  'construction-materials': [
    'Cement Tervak',
    '50 kg bag',
    '25 kg bag',
    '7.50',
    '4.20',
  ],
  wholesale: ['Tea Vestok', 'Box of 20', 'Box of 40', '45.00', '80.00'],
  'event-rental': ['Tent Auroxa', '5 x 5 m', '5 x 10 m', '150.00', '260.00'],
  logistics: [
    'Freight Meridex',
    'City delivery',
    'Regional delivery',
    '90.00',
    '240.00',
  ],
  'auto-parts': ['Brake pads Kappa', 'Front set', 'Rear set', '48.00', '44.00'],
} as const satisfies Record<
  string,
  readonly [string, string, string, string, string]
>;

export type SalesFixturePack = keyof typeof SALES_FIXTURE_SPECS;

export function salesFixtures(pack: SalesFixturePack): MockItemFixture[] {
  const [title, std, alt, stdPrice, altPrice] = SALES_FIXTURE_SPECS[pack];
  const offer = (
    id: string,
    name: string,
    amount: string,
    available: boolean,
  ): MockOfferFixture => ({
    sourceEntityId: `${pack}-${id}`,
    title: name,
    price: { amount, currency: 'USD' },
    pricingBasis: 'PER_UNIT',
    availabilityStatus: available ? 'AVAILABLE' : 'SOLD_OUT',
    seatsLeft: available ? 5 : 0,
    attributes: {},
  });
  return [
    {
      sourceEntityId: `${pack}-001`,
      itemType: 'item',
      title,
      description: `${title} (fictional eval fixture)`,
      attributes: {},
      offers: [
        offer('std', std, stdPrice, true),
        offer('alt', alt, altPrice, false),
      ],
    },
  ];
}

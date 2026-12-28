// Prices the shop charges. The page may display them; a price sent by the browser is never used.
// Same ladder as the Pop Art Mixer: GBP 15 / 25 / 40, EUR and USD rounded up from that.
// Two shapes. Square files sell square. Vertical files sell vertical. Wide files are not a product.
// 15 = £15.00. Delivery is included (0).
export function fileShape(w, h) {
  if (!w || !h) return 'square';
  const r = w / h;
  if (r > 1.15) return 'wide';
  if (r < 0.87) return 'vertical';
  return 'square';
}

export const SHOP = {
  currencies: ['EUR', 'GBP', 'USD'],
  defaultCurrency: 'GBP',
  productName: 'Art Benchmark print',
  sizes: [
    { id: 'S30', shape: 'square', label: '30×30 cm', w: 30, h: 30, prices: { EUR: 18, GBP: 15, USD: 20 } },
    { id: 'S40', shape: 'square', label: '40×40 cm', w: 40, h: 40, prices: { EUR: 30, GBP: 25, USD: 32 } },
    { id: 'S50', shape: 'square', label: '50×50 cm', w: 50, h: 50, prices: { EUR: 48, GBP: 40, USD: 52 } },
    { id: 'A4', shape: 'vertical', label: 'A4 · 21×29.7 cm', w: 21, h: 29.7, prices: { EUR: 18, GBP: 15, USD: 20 } },
    { id: 'A3', shape: 'vertical', label: 'A3 · 29.7×42 cm', w: 29.7, h: 42, prices: { EUR: 30, GBP: 25, USD: 32 } },
    { id: 'A2', shape: 'vertical', label: 'A2 · 42×59.4 cm', w: 42, h: 59.4, prices: { EUR: 48, GBP: 40, USD: 52 } },
  ],
  // A specimen page with #test selects this. A real £1 charge. It opens a Gelato draft and does not print until you approve it.
  testSize: { id: 'test', label: 'Test order', w: 29.7, h: 42, prices: { EUR: 1, GBP: 1, USD: 1 }, test: true },
  shipping: { label: 'Tracked delivery', prices: { EUR: 0, GBP: 0, USD: 0 } },
  countries: ['GB', 'IE', 'FR', 'DE', 'NL', 'BE', 'LU', 'AT', 'ES', 'PT', 'IT', 'PL', 'CZ', 'DK', 'SE', 'FI', 'NO', 'US', 'CA'],
  contact: 'marsxrobertson@gmail.com',
  notify: 'moneyfromthefuture@gmail.com',
  // We charge pounds, euros, or dollars. The visitor's country picks the starting one.
  countryCurrency: {
    GB: 'GBP', GG: 'GBP', JE: 'GBP', IM: 'GBP',
    US: 'USD', CA: 'USD', AU: 'USD', NZ: 'USD',
    IE: 'EUR', FR: 'EUR', DE: 'EUR', NL: 'EUR', BE: 'EUR', LU: 'EUR', AT: 'EUR',
    ES: 'EUR', PT: 'EUR', IT: 'EUR', FI: 'EUR', GR: 'EUR', EE: 'EUR', LT: 'EUR',
    LV: 'EUR', SI: 'EUR', SK: 'EUR', HR: 'EUR', CY: 'EUR', MT: 'EUR',
    PL: 'EUR', CZ: 'EUR', DK: 'EUR', SE: 'EUR', NO: 'EUR',
  },
  printer: {
    products: {
      // Square Gelato ids are not set. A paid square order waits, instead of printing on a portrait sheet.
      A4: 'flat_product_pf_a4_pt_200-gsm-uncoated_cl_4-0_ct_none_prt_none_sft_none_set_none_ver',
      // The £1 test uses the same A4 sheet. orderType stays draft.
      test: 'flat_product_pf_a4_pt_200-gsm-uncoated_cl_4-0_ct_none_prt_none_sft_none_set_none_ver',
      A3: 'flat_product_pf_a3_pt_200-gsm-uncoated_cl_4-0_ct_none_prt_none_sft_none_set_none_ver',
      A2: 'flat_product_pf_a2_pt_200-gsm-uncoated_cl_4-0_ct_none_prt_none_sft_none_set_none_ver',
    },
    orderType: 'draft',
    shipmentMethodUid: '',
  },
  unpaidDays: 7,
};

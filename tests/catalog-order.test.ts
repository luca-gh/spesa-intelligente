import { expect, it } from 'vitest'
import { emptyData, type Data } from '../src/data/types'
import { catalogProducts, catalogTotals } from '../src/data/catalog'
import { sortCatalogProducts, type CatalogSortKey } from '../src/data/catalogOrder'

const data: Data = {
  ...structuredClone(emptyData),
  categories: [
    { id: 'd', name: 'Dolci', sort_order: 0 },
    { id: 'f', name: 'Frutta', sort_order: 1 },
  ],
  generic_products: [
    { id: 'g', name: 'Yogurt', canonical_unit: 'g', is_catalog_group: true, category_id: 'd' },
  ],
  specific_products: [
    {
      id: 'a',
      name: 'Yogurt',
      brand: 'Zeta',
      variant: 'Vaniglia',
      barcode: '12345678',
      generic_product_id: 'g',
      package_quantity: '1000',
      package_unit: 'g',
    },
    {
      id: 'b',
      name: 'Yogurt',
      brand: 'Alfa',
      variant: 'Cacao',
      barcode: '8000500037560',
      generic_product_id: 'g',
      package_quantity: '500',
      package_unit: 'g',
    },
    {
      id: 'c',
      name: 'Acqua',
      brand: 'Beta',
      variant: 'Liscia',
      barcode: null,
      generic_product_id: null,
      package_quantity: null,
      package_unit: null,
    },
  ],
  stores: [
    { id: 's', name: 'PAM', chain: '', address: '', city: '', archived_at: null, pam_discount_enabled: true },
    { id: 't', name: 'Altro', chain: '', address: '', city: '', archived_at: null },
    { id: 'old', name: 'Vecchio', chain: '', address: '', city: '', archived_at: '2026-01-01' },
  ],
  product_prices: [
    { specific_product_id: 'a', store_id: 's', price_amount: '2', discounted_price_amount: '1' },
    { specific_product_id: 'a', store_id: 't', price_amount: '3' },
    { specific_product_id: 'b', store_id: 't', price_amount: '1', discounted_price_amount: '0' },
    { specific_product_id: 'c', store_id: 'old', price_amount: '0' },
  ],
}
const ids = (key: CatalogSortKey, descending = false, store = '', discounted = false) =>
  sortCatalogProducts(catalogProducts(data), data, { key, descending }, store, discounted).map(
    (entry) => entry.product.id,
  )
it('ordina tutti i campi del catalogo, lasciando i valori assenti in fondo', () => {
  expect(ids('name')).toEqual(['c', 'b', 'a'])
  expect(ids('brand')).toEqual(['b', 'c', 'a'])
  expect(ids('variant')).toEqual(['b', 'c', 'a'])
  expect(ids('format')).toEqual(['b', 'a', 'c'])
  expect(ids('format', true)).toEqual(['a', 'b', 'c'])
  expect(ids('category')).toEqual(['c', 'b', 'a'])
  expect(ids('barcode', true)).toEqual(['b', 'a', 'c'])
})
it('ordina i prezzi per supermercato e scenario, con zero, PAM e mancanti', () => {
  expect(ids('price')).toEqual(['b', 'a', 'c'])
  expect(ids('price', true)).toEqual(['a', 'b', 'c'])
  expect(ids('price', false, 's')).toEqual(['a', 'c', 'b'])
  expect(ids('price', false, 't', true)).toEqual(['b', 'c', 'a'])
})
it('normalizza i formati equivalenti e non modifica il catalogo originale', () => {
  const updated = structuredClone(data)
  updated.specific_products[0].package_quantity = '1'
  updated.specific_products[0].package_unit = 'kg'
  const entries = catalogProducts(updated),
    before = entries.map((entry) => entry.product.id)
  expect(
    sortCatalogProducts(entries, updated, { key: 'format', descending: false }).map(
      (entry) => entry.product.id,
    ),
  ).toEqual(['b', 'a', 'c'])
  expect(entries.map((entry) => entry.product.id)).toEqual(before)
})
it('conta una sola volta le schede con prezzi validi, inclusi zero e solo scontato', () => {
  const updated = structuredClone(data)
  updated.product_prices.push({
    specific_product_id: 'c',
    store_id: 't',
    price_amount: null,
    discounted_price_amount: '0',
  })
  expect(catalogTotals(data)).toMatchObject({ products: 3, withPrices: 2 })
  expect(catalogTotals(updated)).toMatchObject({ products: 3, withPrices: 3 })
  updated.specific_products[0].archived_at = '2026-01-01'
  expect(catalogTotals(updated)).toMatchObject({ products: 2, withPrices: 2 })
})

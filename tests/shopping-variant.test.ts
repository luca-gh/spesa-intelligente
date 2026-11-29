import { expect, it } from 'vitest'
import { matchesShoppingProduct, compareCurrentPrices } from '../src/domain/currentPrices'
import { shoppingBrandPrices, shoppingPrices } from '../src/data/shoppingPrices'
import { emptyData, type Data } from '../src/data/types'
const products = [
  {
    id: 'v',
    name: 'Yogurt',
    generic_product_id: 'g',
    brand: 'A',
    variant: 'Vaniglia',
    package_quantity: '500',
    package_unit: 'g' as const,
  },
  {
    id: 'c',
    name: 'Yogurt',
    generic_product_id: 'g',
    brand: 'A',
    variant: 'Cacao',
    package_quantity: '250',
    package_unit: 'g' as const,
  },
  {
    id: 'b',
    name: 'Yogurt',
    generic_product_id: 'g',
    brand: 'B',
    variant: 'Vaniglia',
    package_quantity: '500',
    package_unit: 'g' as const,
  },
]
const item = {
  id: 'i',
  generic_product_id: 'g',
  specific_product_id: null,
  preferred_variant: 'Vaniglia',
  quantity: '2',
  unit: 'conf' as const,
}
const prices = products.map((p, i) => ({
  specific_product_id: p.id,
  store_id: 's',
  price_amount: ['4', '1', '5'][i],
  discounted_price_amount: ['3', '0.5', '2'][i],
}))
it('la variante è indipendente dalla marca e filtra i prezzi compatibili', () => {
  expect(products.filter((p) => matchesShoppingProduct(item, p)).map((p) => p.id)).toEqual(['v', 'b'])
  expect(
    products.filter((p) => matchesShoppingProduct({ ...item, preferred_brand: 'B' }, p)).map((p) => p.id),
  ).toEqual(['b'])
  expect(
    products.filter((p) => matchesShoppingProduct({ ...item, preferred_variant: null }, p)),
  ).toHaveLength(3)
  expect(compareCurrentPrices('s', [item], products, prices).total).toBe('8.00')
})
it('formato e variante sono rispettati insieme, senza ripiego su altre varianti', () => {
  expect(
    compareCurrentPrices(
      's',
      [{ ...item, preferred_package_quantity: '250', preferred_package_unit: 'g' }],
      products,
      prices,
    ).complete,
  ).toBe(false)
  expect(
    compareCurrentPrices('s', [{ ...item, preferred_variant: 'Assente' }], products, prices).lines[0].amount,
  ).toBeNull()
  expect(
    compareCurrentPrices(
      's',
      [{ ...item, specific_product_id: 'c', preferred_variant: null }],
      products,
      prices,
    ).total,
  ).toBe('2.00')
})
function data(): Data {
  return {
    ...structuredClone(emptyData),
    specific_products: products.map((p) => ({ ...p, barcode: null })),
    stores: [{ id: 's', name: 'Negozio', chain: '', address: '', city: '', archived_at: null }],
    shopping_list_items: [{ ...item, list_id: 'l', name: 'Yogurt', note: '', created_at: '' }],
    product_prices: prices,
  }
}
it('variante applicata a entrambi gli scenari e al dettaglio per marca', () => {
  const d = data()
  expect(shoppingPrices(d, 'l', () => '2')[0].total).toBe('8.00')
  expect(shoppingPrices(d, 'l', () => '2', true)[0].total).toBe('4.00')
  expect(shoppingBrandPrices(d, d.shopping_list_items[0], '2').map((b) => b.stores[0].line.amount)).toEqual([
    '8.00',
    '10.00',
  ])
})
it('uno sconto mancante non usa una variante diversa né il prezzo intero', () => {
  const d = data()
  d.product_prices = d.product_prices.map((p) => ({
    ...p,
    discounted_price_amount: p.specific_product_id === 'c' ? '0.50' : null,
  }))
  expect(shoppingPrices(d, 'l', () => '2', true)[0].known).toBe(0)
})

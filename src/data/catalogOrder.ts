import Decimal from 'decimal.js'
import type { Data } from './types'
import { catalogProducts } from './catalog'
import { convert, quantity } from '../domain/math'
import { storePrice } from '../domain/storePrices'

export type CatalogSortKey = 'name' | 'brand' | 'variant' | 'format' | 'price' | 'category' | 'barcode'
export function sortCatalogProducts(
  entries: ReturnType<typeof catalogProducts>,
  data: Data,
  sort: { key: CatalogSortKey; descending: boolean },
  storeId = '',
  discounted = false,
) {
  const compare = (a: string, b: string) => a.localeCompare(b, 'it', { sensitivity: 'base', numeric: true })
  const stores = new Map(data.stores.filter((store) => !store.archived_at).map((store) => [store.id, store]))
  const categories = new Map(data.categories.map((category) => [category.id, category.name]))
  const prices = new Map<string, Decimal>()
  if (sort.key === 'price')
    for (const price of data.product_prices) {
      const store = stores.get(price.store_id)
      const amount = discounted ? price.discounted_price_amount : price.price_amount
      if (!store || (storeId && store.id !== storeId) || amount == null) continue
      const value = new Decimal(storePrice(amount, store))
      const old = prices.get(price.specific_product_id)
      if (!old || value.lt(old)) prices.set(price.specific_product_id, value)
    }
  const values = new Map(
    entries.map((entry) => {
      const product = entry.kind === 'specific' ? entry.product : null
      let value: string | Decimal | null
      switch (sort.key) {
        case 'brand':
          value = product?.brand || null
          break
        case 'variant':
          value = product?.variant || null
          break
        case 'barcode':
          value = product?.barcode || null
          break
        case 'category':
          value = categories.get(entry.categoryId ?? '') ?? 'Altri prodotti'
          break
        case 'price':
          value = prices.get(entry.product.id) ?? null
          break
        case 'format':
          value =
            product?.package_quantity && product.package_unit ? quantity(product.package_quantity) : null
          break
        default:
          value = entry.product.name
      }
      let dimension = ''
      if (sort.key === 'format' && product?.package_unit && value instanceof Decimal) {
        const base =
          product.package_unit === 'kg' ? 'g' : product.package_unit === 'L' ? 'ml' : product.package_unit
        dimension = base
        value = convert(value.toString(), product.package_unit, base)
      }
      return [entry, { value, dimension }] as const
    }),
  )
  return [...entries].sort((a, b) => {
    const left = values.get(a)!,
      right = values.get(b)!
    if (left.value === null || right.value === null)
      return left.value === right.value
        ? compare(a.product.name, b.product.name) || a.product.id.localeCompare(b.product.id)
        : left.value === null
          ? 1
          : -1
    const result =
      compare(left.dimension, right.dimension) ||
      (left.value instanceof Decimal && right.value instanceof Decimal
        ? left.value.cmp(right.value)
        : compare(String(left.value), String(right.value)))
    return (
      (sort.descending ? -1 : 1) * result ||
      compare(a.product.name, b.product.name) ||
      compare(
        a.kind === 'specific' ? a.product.variant : '',
        b.kind === 'specific' ? b.product.variant : '',
      ) ||
      a.product.id.localeCompare(b.product.id)
    )
  })
}

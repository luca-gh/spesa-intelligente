import { unitLabel } from '../domain/math'
import { useState } from 'react'
import Decimal from 'decimal.js'
import { Link, useNavigate } from 'react-router-dom'
import { useApp } from '../data/context'
import { rpc } from '../data/client'
import { AddListItemForm } from '../components/AddListItemForm'
import { CurrentPriceComparison } from '../components/CurrentPriceComparison'
import { shoppingPrices } from '../data/shoppingPrices'
import { ShoppingItemPrices } from '../components/ShoppingItemPrices'
import { matchesShoppingProduct } from '../domain/currentPrices'
import { PamDiscountToggle } from '../components/PamDiscountToggle'
import type { Item } from '../data/types'
import { catalogProducts, productFormat, storeCategories } from '../data/catalog'
import { Empty, Panel, SectionTitle } from '../components/ui'

export function Lists() {
  const { data } = useApp()
  const list = data.shopping_lists[0]
  return list ? (
    <ListDetail key={list.id} id={list.id} />
  ) : (
    <Empty title="Lista non disponibile">Ricarica la pagina per ritrovare la lista della spesa.</Empty>
  )
}

function ListDetail({ id }: { id: string }) {
  const { data, household, itemQuantity, act, busy, online } = useApp()
  const navigate = useNavigate()
  const [storeId, setStoreId] = useState(() => localStorage.getItem(`shopping-store:${household!.id}`) ?? '')
  const store = data.stores.find((s) => s.id === storeId && !s.archived_at)
  const [search, setSearch] = useState('')
  const [edit, setEdit] = useState<string | null>(null)
  const [catalogEdit, setCatalogEdit] = useState<string | null>(null)
  const [sort, setSort] = useState('category')
  const list = data.shopping_lists.find((l) => l.id === id)!
  const items = data.shopping_list_items
    .filter((i) => i.list_id === id && !i.archived_at)
    .sort((a, b) => a.name.localeCompare(b.name, 'it') || a.created_at.localeCompare(b.created_at))
  const pending = items.filter((i) => Number(itemQuantity(i).remaining) > 0)
  const done = items.filter((i) => Number(itemQuantity(i).remaining) === 0)
  const estimates = shoppingPrices(data, id, (item) => itemQuantity(item).remaining)
  const discountEstimates = shoppingPrices(data, id, (item) => itemQuantity(item).remaining, true)
  const brandFor = (item: Item) =>
    data.specific_products.find((p) => p.id === item.specific_product_id)?.brand ?? item.preferred_brand
  const variantFor = (item: Item) =>
    data.specific_products.find((p) => p.id === item.specific_product_id)?.variant ?? item.preferred_variant
  const categoryFor = (item: Item) => {
    const specific = data.specific_products.find((s) => s.id === item.specific_product_id)
    const generic = data.generic_products.find(
      (g) => g.id === (item.generic_product_id ?? specific?.generic_product_id),
    )
    return data.categories.find((c) => c.id === (item.category_id ?? generic?.category_id))
  }
  const order = new Map(storeCategories(data, store?.id ?? '').map((c, index) => [c.id, index]))
  const groups = [...new Set(pending.map((i) => categoryFor(i)?.id ?? ''))].sort(
    (a, b) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER),
  )
  const removeItem = (item: Item) =>
    act(async () => {
      await rpc('remove_list_item', { p_item: item.id, p_version: list.version })
      setEdit(null)
      setCatalogEdit(null)
    }, 'Articolo eliminato dalla lista.')
  const openCatalog = (key: string) =>
    navigate('/catalogo?modifica=' + encodeURIComponent(key) + '&origine=lista-modifica')
  const renderItem = (item: Item) => {
    const q = itemQuantity(item)
    const specific = data.specific_products.find((s) => s.id === item.specific_product_id)
    const brand = specific?.brand ?? item.preferred_brand
    const variant = variantFor(item)
    const catalogEntries = catalogProducts(data).filter(
      (entry) =>
        !entry.product.archived_at &&
        (entry.kind === 'specific'
          ? matchesShoppingProduct({ ...item, quantity: '1' }, entry.product)
          : entry.product.id === item.generic_product_id),
    )
    const format =
      specific ??
      (item.preferred_package_quantity && item.preferred_package_unit
        ? { package_quantity: item.preferred_package_quantity, package_unit: item.preferred_package_unit }
        : null)
    return (
      <article
        className="shopping-item"
        key={item.id}
        aria-label={[item.name, brand, variant].filter(Boolean).join(' · ')}
      >
        <details className="shopping-item-details">
          <summary className="item-text">
            <strong>
              <span>{item.name}</span>
              {brand && <span> · {brand}</span>}
              {variant && <span> · {variant}</span>}
            </strong>
          </summary>
          <div className="item-text">
            <small>
              {q.remaining} {unitLabel(item.unit)} da acquistare
              {format && ` · ${productFormat(format)}`}
              {item.note && ` · ${item.note}`}
            </small>
          </div>
          <ShoppingItemPrices
            item={item}
            estimates={estimates}
            discountEstimates={discountEstimates}
            remaining={q.remaining}
          />
          <div className="inline wrap item-actions">
            <button
              type="button"
              className="button secondary"
              disabled={busy || !online}
              onClick={() => void removeItem(item)}
              aria-label={`Rimuovi dalla lista ${item.name}`}
            >
              Rimuovi dalla lista
            </button>
            <div className="inline item-edit-actions">
              <button
                type="button"
                className="text-button"
                onClick={() => setEdit(edit === item.id ? null : item.id)}
              >
                Modifica articolo nella lista
              </button>
              <button
                type="button"
                className="text-button"
                disabled={!catalogEntries.length}
                title={!catalogEntries.length ? 'Articolo libero: non è presente nel catalogo.' : undefined}
                onClick={() => {
                  if (catalogEntries.length === 1)
                    openCatalog(catalogEntries[0].kind + ':' + catalogEntries[0].product.id)
                  else setCatalogEdit(catalogEdit === item.id ? null : item.id)
                }}
              >
                Modifica articolo nel catalogo
              </button>
            </div>
          </div>
          {catalogEdit === item.id && (
            <label className="field">
              Articolo del catalogo
              <select
                aria-label="Articolo del catalogo"
                value=""
                onChange={(event) => {
                  if (event.target.value) openCatalog(event.target.value)
                }}
              >
                <option value="">Scegli la scheda da modificare</option>
                {catalogEntries.map((entry) => (
                  <option
                    key={entry.kind + ':' + entry.product.id}
                    value={entry.kind + ':' + entry.product.id}
                  >
                    {[
                      entry.product.name,
                      entry.kind === 'specific' ? entry.product.brand : '',
                      entry.kind === 'specific' ? entry.product.variant : '',
                      entry.kind === 'specific' ? productFormat(entry.product) : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!catalogEntries.length && (
            <small className="muted">Articolo libero, non presente nel catalogo.</small>
          )}
          {edit === item.id && (
            <AddListItemForm key={item.id} listId={id} item={item} onSaved={() => setEdit(null)} />
          )}
        </details>
      </article>
    )
  }
  return (
    <>
      <SectionTitle eyebrow={`${pending.length} ARTICOLI DA ACQUISTARE`} title="La lista della spesa." />
      <p>
        <Link to="/negozi?confronto=1">Confronta supermercati →</Link>
      </p>
      <label className="field">
        Supermercato per la spesa
        <select
          aria-label="Supermercato per la spesa"
          value={store?.id ?? ''}
          onChange={(event) => {
            setStoreId(event.target.value)
            localStorage.setItem(`shopping-store:${household!.id}`, event.target.value)
          }}
        >
          <option value="">Ordine iniziale delle categorie</option>
          {data.stores
            .filter((s) => !s.archived_at)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
      </label>
      {store && <PamDiscountToggle key={store.id} store={store} />}
      <label className="field">
        Ordina la lista
        <select value={store ? sort : 'category'} onChange={(event) => setSort(event.target.value)}>
          <option value="category">Per categoria</option>
          <option value="price" disabled={!store}>
            Prezzo dal più caro al meno caro
          </option>
        </select>
      </label>
      {sort === 'price' && store && (
        <p className="muted">
          Ordine per costo della quantità in lista presso {store.name}. Prodotti senza prezzo in fondo.
        </p>
      )}
      <p className="muted">
        Aggiungi ciò che serve e rimuovi ciò che hai preso. La rimozione dalla lista è definitiva. Puoi
        aggiornare i prezzi dal <Link to="/catalogo">Catalogo</Link>.
      </p>
      <Panel title="Prezzi previsti per supermercato">
        <CurrentPriceComparison compact estimates={estimates} discountEstimates={discountEstimates} />
      </Panel>
      <label className="field search-field">
        Filtra articoli
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Cerca nella lista…"
        />
      </label>
      <section className="panel">
        <h2>
          Da acquistare <span className="count">{pending.length}</span>
        </h2>
        {sort === 'price' && store
          ? pending
              .filter((item) =>
                [item.name, brandFor(item), variantFor(item)]
                  .filter(Boolean)
                  .join(' ')
                  .toLocaleLowerCase('it')
                  .includes(search.toLocaleLowerCase('it')),
              )
              .sort((a, b) => {
                const lines = estimates.find((estimate) => estimate.storeId === store.id)?.lines ?? []
                const left = lines.find((line) => line.itemId === a.id)?.amount ?? null
                const right = lines.find((line) => line.itemId === b.id)?.amount ?? null
                return left === null
                  ? right === null
                    ? 0
                    : 1
                  : right === null
                    ? -1
                    : new Decimal(right).cmp(left)
              })
              .map(renderItem)
          : groups.map((group) => {
              const rows = pending.filter(
                (i) =>
                  (categoryFor(i)?.id ?? '') === group &&
                  [i.name, brandFor(i), variantFor(i)]
                    .filter(Boolean)
                    .join(' ')
                    .toLocaleLowerCase('it')
                    .includes(search.toLocaleLowerCase('it')),
              )
              return (
                !!rows.length && (
                  <div className="category-group" key={group}>
                    <h3>{data.categories.find((c) => c.id === group)?.name ?? 'Altri prodotti'}</h3>
                    {rows.map(renderItem)}
                  </div>
                )
              )
            })}
        {!pending.length && <Empty title="La lista è vuota.">Aggiungi un articolo per cominciare.</Empty>}
      </section>
      <Panel title="Aggiungi alla lista">
        <AddListItemForm key={id} listId={id} />
      </Panel>
      {!!done.length && (
        <details className="panel">
          <summary>Articoli già acquistati in precedenza</summary>
          {done.map(renderItem)}
        </details>
      )}
    </>
  )
}

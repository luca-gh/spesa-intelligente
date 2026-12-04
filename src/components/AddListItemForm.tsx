import { unitLabel } from '../domain/math'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Item } from '../data/types'
import { Plus } from 'lucide-react'
import { useApp } from '../data/context'
import { rpc } from '../data/client'
import { bulkPriceUnit, listProductChoices, listProductGroups, productFormat } from '../data/catalog'
import { convert, quantity, units, type Unit } from '../domain/math'
import { Submit } from './ui'
import { ListBarcodePicker } from './ListBarcodePicker'
import { SearchSelect } from './SearchSelect'

export function AddListItemForm({
  listId,
  item,
  onSaved,
}: {
  listId: string
  item?: Item
  onSaved?: () => void
}) {
  const { data, act, busy, online, itemQuantity } = useApp()
  const initialGroup = listProductGroups(data).find(
    (g) =>
      (!!item?.generic_product_id && g.genericId === item.generic_product_id) ||
      g.products.some((p) => p.id === item?.specific_product_id),
  )
  const initialSpecific = data.specific_products.find((p) => p.id === item?.specific_product_id)
  const [search, setSearch] = useState('')
  const [productId, setProductId] = useState(initialGroup?.id ?? '')
  const [searchSelection, setSearchSelection] = useState(initialGroup?.id ?? '')
  const [brand, setBrand] = useState(initialSpecific?.brand ?? item?.preferred_brand ?? '')
  const [variant, setVariant] = useState(initialSpecific?.variant ?? item?.preferred_variant ?? '')
  const [formatId, setFormatId] = useState(
    initialSpecific?.id ??
      initialGroup?.products.find(
        (p) =>
          p.package_quantity === item?.preferred_package_quantity &&
          p.package_unit === item?.preferred_package_unit,
      )?.id ??
      '',
  )
  const [exactId, setExactId] = useState(initialSpecific?.id ?? '')
  const [name, setName] = useState(initialGroup ? '' : (item?.name ?? ''))
  const [category, setCategory] = useState(item?.category_id ?? '')
  const [note, setNote] = useState(item?.note ?? '')
  const [requested, setRequested] = useState(item ? itemQuantity(item).requested : '1')
  const [unit, setUnit] = useState<Unit>(item?.unit ?? 'pz')
  const [error, setError] = useState('')
  const [scanRevision, setScanRevision] = useState(0)
  const [params, setParams] = useSearchParams()
  const incomingProduct = params.get('prodotto')
  const groups = listProductGroups(data)
  const choices = listProductChoices(groups, search, searchSelection)
  const group = groups.find((g) => g.id === productId)
  const specific = data.specific_products.find((p) => p.id === exactId && !p.archived_at)
  const candidates =
    group?.products.filter((p) => (!brand || p.brand === brand) && (!variant || p.variant === variant)) ?? []
  const variants = [
    ...new Set(
      group?.products
        .filter((p) => !brand || p.brand === brand)
        .map((p) => p.variant)
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b, 'it'))
  const brands = [...new Set(group?.products.map((p) => p.brand).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'it'),
  )
  const formats = candidates
    .filter((p) => p.package_quantity && p.package_unit)
    .filter((p, index, all) => all.findIndex((other) => productFormat(other) === productFormat(p)) === index)
  const format = candidates.find((p) => p.id === formatId)
  const baseUnit =
    format?.package_unit ??
    specific?.package_unit ??
    bulkPriceUnit(
      data,
      candidates.map((p) => p.id),
    )
  const availableUnits = baseUnit
    ? units.filter((candidate) => {
        if (candidate === 'conf') return !!(format?.package_quantity || specific?.package_quantity)
        try {
          convert('1', candidate, baseUnit)
          return true
        } catch {
          return false
        }
      })
    : units
  const chooseProduct = useCallback(
    (id: string, exact = true) => {
      const all = listProductGroups(data)
      const next = all.find((g) => g.id === id || g.products.some((p) => p.id === id))
      const card = exact ? data.specific_products.find((p) => p.id === id) : undefined
      setProductId(next?.id ?? '')
      setSearchSelection(next?.id ?? '')
      setBrand(card?.brand ?? '')
      setVariant(card?.variant ?? '')
      setFormatId(card?.package_quantity && card.package_unit ? card.id : '')
      setExactId(card?.id ?? '')
      if (exact) setSearch('')
      setName('')
      setError('')
      setUnit(
        card?.package_unit ??
          bulkPriceUnit(data, card ? [card.id] : (next?.products.map((p) => p.id) ?? [])) ??
          (next ? 'conf' : 'pz'),
      )
      setRequested(card?.package_quantity ?? '1')
    },
    [
      data,
      setProductId,
      setSearchSelection,
      setBrand,
      setVariant,
      setFormatId,
      setExactId,
      setSearch,
      setName,
      setError,
      setUnit,
      setRequested,
    ],
  )

  useEffect(() => {
    if (item || !incomingProduct || busy) return
    let active = true
    void Promise.resolve().then(() => {
      if (!active) return
      if (data.specific_products.some((p) => p.id === incomingProduct && !p.archived_at))
        chooseProduct(incomingProduct)
      else setError('Prodotto non disponibile. Controlla il Catalogo oppure inserisci un articolo libero.')
      setParams(
        (current) => {
          current.delete('prodotto')
          return current
        },
        { replace: true },
      )
    })
    return () => {
      active = false
    }
  }, [item, incomingProduct, busy, data.specific_products, chooseProduct, setParams])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!group && !name.trim()) {
      setError('Scrivi il nome dell’articolo oppure scegli un prodotto dal catalogo.')
      return
    }
    let amount: string
    try {
      const parsed = quantity(requested)
      if (!parsed.gt(0)) throw new Error('Non positivo')
      if (baseUnit && unit !== 'conf') convert(parsed.toString(), unit, baseUnit)
      amount = parsed.toString()
    } catch {
      setError('Inserisci una quantità maggiore di zero e un’unità compatibile con il prodotto.')
      return
    }
    const saved = await act(() =>
      rpc('save_shopping_item', {
        p_list: listId,
        p_name: group?.name ?? name.trim(),
        p_quantity: amount,
        p_unit: unit,
        p_generic: specific ? null : (group?.genericId ?? null),
        p_specific: specific?.id ?? null,
        p_brand: specific ? null : brand || null,
        p_variant: specific ? null : variant || null,
        p_category: group ? null : category || null,
        p_item: item?.id ?? null,
        p_version: item ? data.shopping_lists.find((list) => list.id === listId)?.version : null,
        p_note: note,
        p_package_quantity: specific ? null : (format?.package_quantity ?? null),
        p_package_unit: specific ? null : (format?.package_unit ?? null),
      }),
    )
    if (saved) {
      chooseProduct('')
      setScanRevision((v) => v + 1)
      setCategory('')
      setNote('')
      onSaved?.()
    }
  }

  return (
    <>
      <ListBarcodePicker key={scanRevision} onSelect={(id) => chooseProduct(id)} />
      <form
        className="form item-form"
        aria-label={item ? 'Modifica articolo della lista' : 'Aggiungi un articolo alla lista'}
        onSubmit={save}
      >
        <SearchSelect
          className="catalog-product"
          label="Prodotto dal catalogo"
          name="product"
          choices={choices}
          value={group ? searchSelection : ''}
          query={search}
          onQueryChange={setSearch}
          onSelect={(id) => {
            const choice = choices.find((c) => c.value === id)
            if (choice) {
              chooseProduct(choice.groupId, false)
              setSearchSelection(choice.value)
              setBrand(choice.brand ?? '')
              setVariant(choice.variant ?? '')
              const bulk = bulkPriceUnit(
                data,
                groups
                  .find((g) => g.id === choice.groupId)
                  ?.products.filter(
                    (p) =>
                      (!choice.brand || p.brand === choice.brand) &&
                      (!choice.variant || p.variant === choice.variant),
                  )
                  .map((p) => p.id) ?? [],
              )
              if (bulk) setUnit(bulk)
            } else if (productId) chooseProduct('', false)
          }}
          required={false}
          disabled={!groups.length}
          placeholder="Scrivi nome, marca o variante…"
          emptyText="Nessun prodotto trovato."
        />
        {group && (
          <>
            {!!brands.length && (
              <label className="field">
                <span>Marca (facoltativa)</span>
                <select
                  aria-label="Marca (facoltativa)"
                  value={brand}
                  disabled={busy || !online}
                  onChange={(event) => {
                    setBrand(event.target.value)
                    setVariant('')
                    setSearchSelection(group.id)
                    setFormatId('')
                    setExactId('')
                    setRequested('1')
                    setUnit(
                      bulkPriceUnit(
                        data,
                        group.products
                          .filter((p) => !event.target.value || p.brand === event.target.value)
                          .map((p) => p.id),
                      ) ?? 'conf',
                    )
                  }}
                >
                  <option value="">Qualsiasi marca</option>
                  {brands.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
              </label>
            )}
            {!!variants.length && (
              <label className="field">
                <span>Variante (facoltativa)</span>
                <select
                  aria-label="Variante (facoltativa)"
                  value={variant}
                  disabled={busy || !online}
                  onChange={(event) => {
                    const next = event.target.value
                    setVariant(next)
                    setSearchSelection(group.id)
                    setFormatId('')
                    setExactId('')
                    setRequested('1')
                    setUnit(
                      bulkPriceUnit(
                        data,
                        group.products
                          .filter((p) => (!brand || p.brand === brand) && (!next || p.variant === next))
                          .map((p) => p.id),
                      ) ?? 'conf',
                    )
                  }}
                >
                  <option value="">Qualsiasi variante</option>
                  {variants.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!!formats.length && (
              <label className="field">
                <span>Formato (facoltativo)</span>
                <select
                  aria-label="Formato (facoltativo)"
                  value={
                    formats.some((p) => p.id === formatId)
                      ? formatId
                      : format
                        ? (formats.find((p) => productFormat(p) === productFormat(format))?.id ?? '')
                        : ''
                  }
                  disabled={busy || !online}
                  onChange={(event) => {
                    const next = candidates.find((p) => p.id === event.target.value)
                    setFormatId(event.target.value)
                    setExactId('')
                    setRequested(next?.package_quantity ?? '1')
                    setUnit(next?.package_unit ?? 'conf')
                  }}
                >
                  <option value="">Qualsiasi formato</option>
                  {formats.map((p) => (
                    <option key={p.id} value={p.id}>
                      {productFormat(p)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              className="text-button item-help"
              disabled={busy || !online}
              onClick={() => chooseProduct('')}
            >
              Scrivi un articolo libero
            </button>
          </>
        )}
        {!group && (
          <label className="field item-name">
            <span>Nome per articolo libero</span>
            <input
              name="name"
              value={name}
              required
              disabled={busy || !online}
              maxLength={200}
              placeholder="Scrivi nome"
              onChange={(event) => {
                setName(event.target.value)
                setError('')
              }}
            />
          </label>
        )}
        {!group && (
          <label className="field">
            <span>Categoria articolo libero</span>
            <select
              aria-label="Categoria articolo libero"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              disabled={busy || !online}
            >
              <option value="">Altri prodotti</option>
              {[...data.categories]
                .filter((c) => c.name !== 'Altri prodotti')
                .sort((a, b) => a.name.localeCompare(b.name, 'it'))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>Quantità</span>
          <input
            name="quantity"
            value={requested}
            inputMode="decimal"
            required
            disabled={busy || !online}
            maxLength={30}
            onChange={(event) => {
              setRequested(event.target.value)
              setError('')
            }}
          />
        </label>
        <label className="field">
          <span>Unità</span>
          <select
            name="unit"
            aria-label="Unità"
            value={unit}
            disabled={busy || !online}
            onChange={(event) => {
              const next = event.target.value as Unit
              try {
                const pack = format ?? specific
                if (group && unit === 'conf' && pack?.package_quantity && pack.package_unit)
                  setRequested(
                    convert(
                      quantity(requested).mul(pack.package_quantity).toString(),
                      pack.package_unit,
                      next,
                    ).toString(),
                  )
                else if (group && next === 'conf' && pack?.package_quantity && pack.package_unit)
                  setRequested(
                    convert(requested, unit, pack.package_unit).div(pack.package_quantity).toString(),
                  )
                else if (group) setRequested(convert(requested, unit, next).toString())
              } catch {
                /* Preserve incomplete quantity. */
              }
              setUnit(next)
              setError('')
            }}
          >
            {availableUnits.map((u) => (
              <option key={u} value={u}>
                {unitLabel(u)}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p className="item-help form-error" role="alert">
            {error}
          </p>
        )}
        <label className="field">
          <span>Note</span>
          <input
            name="note"
            value={note}
            maxLength={2000}
            disabled={busy || !online}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <Submit>
          {item ? (
            'Salva'
          ) : (
            <>
              <Plus size={18} /> Aggiungi
            </>
          )}
        </Submit>
        {item && (
          <button type="button" className="text-button" onClick={onSaved}>
            Annulla
          </button>
        )}
      </form>
    </>
  )
}

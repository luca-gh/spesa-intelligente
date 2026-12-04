import { useEffect, useRef, useState } from 'react'
import { useApp } from '../data/context'
import { validBarcode } from '../domain/math'
import { BarcodeCamera } from './BarcodeCamera'
export function BarcodeImport({
  onOpen,
  onCodeOnly,
  initialCode = '',
  onConsumed,
}: {
  onOpen: (id: string) => void
  onCodeOnly: (code: string, message: string) => void
  initialCode?: string
  onConsumed: () => void
}) {
  const { data, busy } = useApp()
  const [message, setMessage] = useState('')
  const consumed = useRef('')
  const receive = (raw: string) => {
    const code = raw.trim()
    if (!validBarcode(code)) {
      setMessage('Il checksum EAN non è valido. Ricontrolla le cifre.')
      return
    }
    const local = data.specific_products.find((product) => product.barcode === code)
    if (local) {
      onOpen(local.id)
      return
    }
    onCodeOnly(code, 'Codice acquisito. Compila i dati del prodotto.')
  }
  useEffect(() => {
    if (!initialCode || consumed.current === initialCode) return
    consumed.current = initialCode
    void Promise.resolve().then(() => {
      onConsumed()
      receive(initialCode)
    })
  })
  return (
    <section aria-label="Acquisisci codice EAN">
      <BarcodeCamera disabled={busy} onDetected={receive} />
      {message && <p role="status">{message}</p>}
    </section>
  )
}

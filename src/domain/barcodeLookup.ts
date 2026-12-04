import type { Unit } from './math'
export interface BarcodeProduct {
  barcode: string
  name: string
  brand: string
  size: string
  unit: Unit | ''
  categories: string[]
  sourceUrl: string
}

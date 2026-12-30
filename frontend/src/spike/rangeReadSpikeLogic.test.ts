import { describe, expect, it } from 'vitest'
import {
  parseContentRange,
  parseWholeNumber,
  rangeVerdict,
  sizeUrlFor,
  totals,
  type RequestRecord,
} from './rangeReadSpikeLogic'

const record = (over: Partial<RequestRecord>): RequestRecord => ({
  kind: 'bytes', range: null, status: 200, bytes: 0, contentRange: null, acceptRanges: null, contentLength: null, atMs: 0, ...over,
})

describe('parseContentRange', () => {
  it('reads start, end and total', () => {
    expect(parseContentRange('bytes 0-65535/104857600')).toEqual({ start: 0, end: 65535, total: 104857600 })
  })
  it('takes an unknown total', () => {
    expect(parseContentRange('bytes 10-19/*')).toEqual({ start: 10, end: 19, total: null })
  })
  it('refuses a missing header, another unit and a reversed range', () => {
    expect(parseContentRange(null)).toBeNull()
    expect(parseContentRange('items 0-1/2')).toBeNull()
    expect(parseContentRange('bytes 9-1/20')).toBeNull()
  })
})

describe('parseWholeNumber', () => {
  it('takes digits at or above the minimum only', () => {
    expect(parseWholeNumber(' 400 ')).toBe(400)
    expect(parseWholeNumber('0')).toBeNull()
    expect(parseWholeNumber('1e3')).toBeNull()
    expect(parseWholeNumber('')).toBeNull()
  })
})

describe('sizeUrlFor', () => {
  it('turns a Drive media address into its size address and keeps other parameters', () => {
    expect(sizeUrlFor('https://www.googleapis.com/drive/v3/files/abc123?alt=media')).toBe(
      'https://www.googleapis.com/drive/v3/files/abc123?fields=size',
    )
    expect(sizeUrlFor('http://localhost:5186/drive/v3/files/a.pdf?alt=media&expose=0')).toBe(
      'http://localhost:5186/drive/v3/files/a.pdf?expose=0&fields=size',
    )
  })
  it('is null for any other address', () => {
    expect(sizeUrlFor('https://example.com/a.pdf')).toBeNull()
    expect(sizeUrlFor('https://www.googleapis.com/drive/v3/files/abc123')).toBeNull()
    expect(sizeUrlFor('not a url')).toBeNull()
  })
})

describe('totals and rangeVerdict', () => {
  const ranged = record({ range: 'bytes=0-65535', status: 206, bytes: 65536 })
  it('adds up the first records only when a count is given', () => {
    const records = [ranged, record({ kind: 'size', bytes: 20 }), record({ range: 'bytes=1-2', status: 206, bytes: 2 })]
    expect(totals(records, 2)).toEqual({ requests: 2, bytes: 65556, partial: 1, whole: 0 })
    expect(totals(records).requests).toBe(3)
  })
  it('says honoured, ignored or not asked', () => {
    expect(rangeVerdict([ranged])).toBe('honoured')
    expect(rangeVerdict([record({ range: 'bytes=0-65535', status: 200 })])).toBe('ignored')
    expect(rangeVerdict([record({ status: 200 })])).toBe('not-asked')
  })
})

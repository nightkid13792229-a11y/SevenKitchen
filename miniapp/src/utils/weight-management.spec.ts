import { describe, expect, it } from 'vitest'
import {
  buildInitialWeightRecordPayload,
  buildProfileWeightRecordPayload,
  detectWeightUnitTypo,
  filterWeightRecordsByRange,
  formatWeightChangeText,
  formatWeightRecordDateTick,
  formatWeightTrendRange,
  formatKgAndJinPair,
  getWeightDeltaBadge,
  findPreferredDogIndex,
  getWeightSyncSignalKey,
  getWeightSyncValueKey,
  getWeightChartDateTickIndexes,
  sampleWeightChartPoints,
  shouldDefaultSyncCurrentWeightRecord,
  shouldPersistProfileWeightRecord,
} from './weight-management'

describe('weight-management', () => {
  const dogs = [
    { id: 'dog-1', name: 'Seven' },
    { id: 'dog-2', name: 'Milo' },
    { id: 'dog-3', name: 'Coco' },
  ]

  it('returns the index of the preferred dog when it exists', () => {
    expect(findPreferredDogIndex(dogs, 'dog-2')).toBe(1)
  })

  it('returns -1 when the preferred dog is missing', () => {
    expect(findPreferredDogIndex(dogs, 'dog-9')).toBe(-1)
  })

  it('returns -1 when no preferred dog id is provided', () => {
    expect(findPreferredDogIndex(dogs, '')).toBe(-1)
    expect(findPreferredDogIndex(dogs, null)).toBe(-1)
  })

  it('builds a stable storage key for weight sync notifications', () => {
    expect(getWeightSyncSignalKey('dog-2')).toBe('dog-weight-sync:dog-2')
  })

  it('builds a stable storage key for synced weight values', () => {
    expect(getWeightSyncValueKey('dog-2')).toBe('dog-weight-sync-value:dog-2')
  })

  it('builds an initial profile weight record payload for dog creation', () => {
    expect(buildInitialWeightRecordPayload({
      recordDate: '2026-04-07',
      weightKg: 6.7,
    })).toEqual({
      recordDate: '2026-04-07',
      weightKg: 6.7,
      note: '建档初始体重',
      syncedToProfile: true,
    })
  })

  it('marks profile weight changes as historical records when the value actually changes', () => {
    expect(shouldPersistProfileWeightRecord({
      previousWeightKg: 6.7,
      nextWeightKg: 5,
    })).toBe(true)
  })

  it('does not create a history record when profile weight stays the same', () => {
    expect(shouldPersistProfileWeightRecord({
      previousWeightKg: 6.7,
      nextWeightKg: 6.7,
    })).toBe(false)
  })

  it('builds a synced profile weight record payload for overview saves', () => {
    expect(buildProfileWeightRecordPayload({
      recordDate: '2026-04-07',
      weightKg: 5,
    })).toEqual({
      recordDate: '2026-04-07',
      weightKg: 5,
      note: '档案体重更新',
      syncedToProfile: true,
    })
  })

  it('defaults sync-to-profile on when the new record is the latest and changes current weight', () => {
    expect(shouldDefaultSyncCurrentWeightRecord({
      currentWeightKg: 6.7,
      newWeightKg: 5,
      recordDate: '2026-04-07',
      latestRecordDate: '2026-04-06',
    })).toBe(true)
  })

  it('defaults sync-to-profile off when the record does not change the current weight or is older than the latest history', () => {
    expect(shouldDefaultSyncCurrentWeightRecord({
      currentWeightKg: 6.7,
      newWeightKg: 6.7,
      recordDate: '2026-04-07',
      latestRecordDate: '2026-04-06',
    })).toBe(false)

    expect(shouldDefaultSyncCurrentWeightRecord({
      currentWeightKg: 6.7,
      newWeightKg: 5,
      recordDate: '2026-04-05',
      latestRecordDate: '2026-04-06',
    })).toBe(false)
  })

  it('formats chart date ticks as month/day labels', () => {
    expect(formatWeightRecordDateTick('2026-04-07')).toBe('4/7')
    expect(formatWeightRecordDateTick('2026-12-01')).toBe('12/1')
  })

  it('formats weight changes as percentages relative to the previous record', () => {
    expect(formatWeightChangeText(6, 5)).toBe('↑20%')
    expect(formatWeightChangeText(5.4, 6)).toBe('↓10%')
    expect(formatWeightChangeText(5.625, 5)).toBe('↑12.5%')
  })

  it('keeps stable or invalid percentage changes neutral', () => {
    expect(formatWeightChangeText(5, 5)).toBe('→')
    expect(formatWeightChangeText(5, 0)).toBe('→')
  })

  it('renders a small set of evenly spaced date ticks for dense charts', () => {
    expect(getWeightChartDateTickIndexes(0)).toEqual([])
    expect(getWeightChartDateTickIndexes(1)).toEqual([0])
    expect(getWeightChartDateTickIndexes(4)).toEqual([0, 1, 2, 3])
    expect(getWeightChartDateTickIndexes(10)).toEqual([0, 3, 6, 9])
  })

  it('gives directional semantic tones for LOSS / GAIN / neutral weight changes', () => {
    expect(getWeightDeltaBadge(15.5, 16, 'LOSS')).toEqual({
      text: '↓3.1%',
      tone: 'good',
    })
    expect(getWeightDeltaBadge(16.5, 16, 'LOSS')).toEqual({
      text: '↑3.1%',
      tone: 'warn',
    })
    expect(getWeightDeltaBadge(10.5, 10, 'GAIN')).toEqual({
      text: '↑5%',
      tone: 'good',
    })
    expect(getWeightDeltaBadge(9.5, 10, 'GAIN')).toEqual({
      text: '↓5%',
      tone: 'alert',
    })
    expect(getWeightDeltaBadge(10, 10, 'LOSS')).toEqual({
      text: '→',
      tone: 'neutral',
    })
  })

  it('formats kg/jin pairs and trend range summary cleanly', () => {
    expect(formatKgAndJinPair(12.5)).toEqual({
      kgText: '12.5 kg',
      jinText: '25 斤',
      pairText: '12.5 kg · 25 斤',
    })
    expect(formatWeightTrendRange([16.5, 15.8, 14.2])).toBe('近 3 次 · 14.2 ~ 16.5 kg')
    expect(formatWeightTrendRange([])).toBe('')
  })

  it('filters weight records by time window (3m / 1y / all)', () => {
    const now = new Date('2026-12-27T00:00:00Z')
    const records = [
      { id: '1', recordDate: '2026-12-20' },
      { id: '2', recordDate: '2026-10-15' },
      { id: '3', recordDate: '2026-03-10' },
      { id: '4', recordDate: '2025-01-05' },
    ]
    expect(filterWeightRecordsByRange(records, '3m', now).map((r) => r.id)).toEqual(['1', '2'])
    expect(filterWeightRecordsByRange(records, '1y', now).map((r) => r.id)).toEqual(['1', '2', '3'])
    expect(filterWeightRecordsByRange(records, 'all', now).map((r) => r.id)).toEqual(['1', '2', '3', '4'])
  })

  it('detects suspected jin-as-kg typo (~2x) and >15% jump while staying silent within 15%', () => {
    // 10% change -> silent
    expect(detectWeightUnitTypo({ inputValue: 11, unit: 'KG', previousWeightKg: 10 })).toBeNull()
    // 25 kg entered in KG when previous was 12.5 kg -> suspected jin-as-kg, suggests 12.5 kg
    expect(detectWeightUnitTypo({ inputValue: 25, unit: 'KG', previousWeightKg: 12.5 })).toEqual({
      isLikelyJinAsKg: true,
      suggestedKg: 12.5,
      changePercent: 100,
    })
    // 25% jump but not ~2x -> warn without halving suggestion
    expect(detectWeightUnitTypo({ inputValue: 13, unit: 'KG', previousWeightKg: 10 })).toEqual({
      isLikelyJinAsKg: false,
      suggestedKg: null,
      changePercent: 30,
    })
    // JIN mode entering 25 jin (= 12.5 kg) when previous was 12.5 kg -> silent
    expect(detectWeightUnitTypo({ inputValue: 25, unit: 'JIN', previousWeightKg: 12.5 })).toBeNull()
  })

  it('evenly downsamples large weight history while preserving first, last, min and max points', () => {
    const dense = Array.from({ length: 60 }, (_, idx) => ({
      recordDate: `2026-01-${String(idx + 1).padStart(2, '0')}`,
      weightKg: idx === 17 ? 8.2 : idx === 42 ? 15.8 : 11 + (idx % 3) * 0.2,
    }))
    const sampled = sampleWeightChartPoints(dense, 24)
    expect(sampled.length).toBe(24)
    expect(sampled[0]).toEqual(dense[0])
    expect(sampled[sampled.length - 1]).toEqual(dense[59])
    expect(sampled.some((p) => p.weightKg === 8.2)).toBe(true)
    expect(sampled.some((p) => p.weightKg === 15.8)).toBe(true)
  })
})

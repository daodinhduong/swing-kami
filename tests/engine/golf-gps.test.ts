import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CLUB_BAG,
  computeBearingDegrees,
  computeGreenDistances,
  formatDistance,
  haversineMeters,
  metersToYards,
  suggestClub,
  suggestClubFromBag,
} from '../../shared/engine/golf-gps'

describe('golf-gps engine', () => {
  it('computes haversine distance accurately (~111m per 0.001 deg lat)', () => {
    const d = haversineMeters({ lat: 10.86, lng: 106.9 }, { lat: 10.861, lng: 106.9 })
    expect(d).toBeGreaterThan(110)
    expect(d).toBeLessThan(112)
  })

  it('computes dynamic Front < Center < Back distances using green polygon', () => {
    // Square green centered at (10.86, 106.90), ~20m half-size (~0.00018 deg)
    const center = { lat: 10.86, lng: 106.9 }
    const greenPoly = [
      { lat: 10.85982, lng: 106.89982 },
      { lat: 10.85982, lng: 106.90018 },
      { lat: 10.86018, lng: 106.90018 },
      { lat: 10.86018, lng: 106.89982 },
    ]
    // Player ~150m south of green
    const player = { lat: 10.85865, lng: 106.9 }

    const res = computeGreenDistances(player, center, greenPoly)
    expect(res.frontMeters).toBeLessThan(res.centerMeters)
    expect(res.backMeters).toBeGreaterThan(res.centerMeters)
    expect(res.backMeters - res.frontMeters).toBeGreaterThan(35)
    expect(res.backMeters - res.frontMeters).toBeLessThan(45)
  })

  it('converts meters to yards and suggests appropriate clubs', () => {
    expect(formatDistance(100, 'yards')).toBe(109)
    expect(formatDistance(100, 'meters')).toBe(100)
    expect(metersToYards(137.16)).toBeCloseTo(150, 0)

    expect(suggestClub(230).club).toContain('Driver')
    expect(suggestClub(150).club).toContain('Sắt 7')
    expect(suggestClub(8).club).toContain('Putter')
  })

  it('suggests club from personal club bag distances', () => {
    const customBag = [
      { clubType: 'iron_7', carryYards: 165 },
      { clubType: 'iron_8', carryYards: 150 },
      { clubType: 'pw', carryYards: 120 },
    ]
    expect(suggestClubFromBag(150, customBag).club).toContain('Sắt 8')
    expect(suggestClubFromBag(164, customBag).club).toContain('Sắt 7')
    expect(suggestClubFromBag(10, DEFAULT_CLUB_BAG).club).toContain('Putter')
  })

  it('computes compass bearing accurately (N=0, E=90, S=180, W=270)', () => {
    const o = { lat: 10.86, lng: 106.9 }
    expect(computeBearingDegrees(o, { lat: 10.87, lng: 106.9 })).toBeCloseTo(0, 0)
    expect(computeBearingDegrees(o, { lat: 10.86, lng: 106.91 })).toBeCloseTo(90, 0)
    expect(computeBearingDegrees(o, { lat: 10.85, lng: 106.9 })).toBeCloseTo(180, 0)
    expect(computeBearingDegrees(o, { lat: 10.86, lng: 106.89 })).toBeCloseTo(270, 0)
  })
})

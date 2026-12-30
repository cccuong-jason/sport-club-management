import { describe, expect, test } from 'vitest'
import {
  cleanName,
  loadOvertureConfig,
  overtureClassifier,
  overtureRulesHash,
} from '../src/overture/classify'
import { COURT, vi } from './overture-helpers'

const classify = overtureClassifier()
const read = (name: string, hierarchy: string[] = []) => {
  const v = classify(vi(name), hierarchy)
  return v.venue ? `${v.sports.join('+')}:${v.reason}` : v.reason
}
const FACILITY = ['sports_and_recreation', 'sport_or_fitness_facility']
const FIELD = [...FACILITY, 'sport_field', 'soccer_field']
const CAFE = ['food_and_drink', 'coffee_shop']
const SHOE_SHOP = ['shopping', 'shoe_store']

describe('which Overture places are sports venues', () => {
  test.each([
    // The name says a sport and a place: kept, whatever the category.
    ['S{e2}n C{1ea7}u L{f4}ng Lotus', ['shopping'], 'badminton:name_place'],
    ['San cau long Lotus', [], 'badminton:name_place'],
    ['S{e2}n B{f3}ng {110}{e1} Mini Lotus', ['sport_league'], 'football:name_place'],
    ['Lotus Tennis Court', [], 'tennis:name_place'],
    ['S{e2}n Ph{1ee7}i Lotus', [], 'football:name_place'],
    ['S{e2}n c{1ecf} nh{e2}n t{1ea1}o Lotus', [], 'football:name_place'],
    ['Lotus Phones - S{e2}n b{f3}ng Lotus', ['shopping', 'mobile_phone_store'], 'unsure'],
    ['B{e1}nh M{ec} S{e2}n Banh', ['food_and_drink', 'restaurant'], 'unsure'],
    ['S{e2}n Banh Lotus', ['food_and_drink', 'restaurant'], 'football:name_place'],
    // A numbered court of another sport is not a seven-a-side pitch.
    ['Lotus Pickleball - S{e2}n 7', [], 'pickleball:name_place'],
    // The name says a sport: the category must say it is a place.
    ['Lotus Pickleball', FACILITY, 'pickleball:name_and_category'],
    ['Lotus Pickleball', ['sport_league'], 'unsure'],
    ['Lotus Pickleball & Coffee', FACILITY, 'pickleball:name_and_category'],
    ['Lotus Pickleball & Coffee', CAFE, 'food'],
    // The ball is no trade.
    ['B{f3}ng B{e0}n Lotus', FACILITY, 'table_tennis:name_and_category'],
    // Football by name alone is a team or a class as often as a pitch.
    ['Lotus Football', FIELD, 'unsure'],
    // The category says a sport: the name must say it is a place.
    ['S{e2}n v{1ead}n {111}{1ed9}ng Lotus', FIELD, 'football:category_and_place'],
    ['Lotus Bank', [...COURT, 'tennis_court'], 'unsure'],
    ['Lotus Sport', [...COURT, 'badminton_court'], 'goods'],
  ])('%s %j: %s', (name, hierarchy, verdict) => {
    expect(read(name, hierarchy)).toBe(verdict)
  })

  test.each([
    ['Shop C{1ea7}u L{f4}ng Lotus', SHOE_SHOP, 'shop'],
    ['Gi{e0}y B{f3}ng {110}{e1} Lotus', SHOE_SHOP, 'shop'],
    ['Thi c{f4}ng s{e2}n Pickleball Lotus', FACILITY, 'builder'],
    ['Li{ea}n {110}o{e0}n B{f3}ng R{1ed5} Lotus', [], 'organisation'],
    ['Trung t{e2}m d{1ea1}y b{f3}ng {111}{e1} Lotus', FACILITY, 'training'],
    ['Lotus Badminton Academy', FACILITY, 'training'],
    ['Lotus Tennis Team', [...COURT, 'tennis_court'], 'team'],
    ['Cafe B{f3}ng {110}{e1} Lotus', CAFE, 'food'],
    ['Lotus Billiards & Pickleball', ['pool_billiards'], 'other_place'],
    ['Lotus Bakery', ['food_and_drink', 'bakery'], 'not_sport'],
    // A seller of artificial grass, and a firm that says where it is: the name starts with a trade.
    ['C{1ecf} nh{e2}n t{1ea1}o s{e2}n b{f3}ng {111}{e1}, s{e2}n v{1b0}{1edd}n', [], 'shop'],
    ['Ch{111}t Lotus. S{e2}n C{1ecf}, Lane 1', ['professional_service'], 'builder'],
    ['Cty Lotus - S{e2}n b{f3}ng Lotus', [], 'builder'],
  ])('%s is not one: %s', (name, hierarchy, reason) => {
    expect(read(name, hierarchy)).toBe(reason)
  })

  test('words that only look like a sport without their accents are not one', () => {
    // A bridge named Long; a hotel named after a flower; cake specialities.
    expect(read('C{1ea7}u Long Lotus')).toBe('not_sport')
    expect(read('Kh{e1}ch s{1ea1}n B{f4}ng Sen')).toBe('not_sport')
    expect(read('{110}{1eb7}c s{1ea3}n B{e1}nh Lotus')).toBe('not_sport')
    // A quarter whose name is written like the word for a class or a soup keeps its courts.
    expect(read('Pickleball L{e2}u Lotus', FACILITY)).toBe('pickleball:name_and_category')
    // Decomposed accents read the same as composed ones.
    expect(classify(vi('S{e2}n C{1ea7}u L{f4}ng Lotus').normalize('NFD'), []).venue).toBe(true)
  })

  test('a name is one line without loose ends', () => {
    expect(cleanName('Lotus  Pickleball () East - ')).toBe('Lotus Pickleball East')
    expect(cleanName('Court 79 Lotus 2')).toBe('Court 79 Lotus 2')
  })

  test('the config is validated, and its hash follows its content', () => {
    const cfg = loadOvertureConfig()
    expect(cfg.licences.allowed).toEqual(['CDLA-Permissive-2.0', 'Apache-2.0', 'CC0-1.0'])
    expect(overtureRulesHash(cfg)).toBe(overtureRulesHash(loadOvertureConfig()))
    expect(overtureRulesHash({ ...cfg, minConfidence: 0.7 })).not.toBe(overtureRulesHash(cfg))
    expect(() =>
      loadOvertureConfig({ ...cfg, names: { ...cfg.names, place: ['S\u00e2n'] } }),
    ).toThrow()
  })
})

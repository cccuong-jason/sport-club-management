/** Areas of the map (ADR 0067): provinces and their units by GSO code, with OSM outlines. */
export {
  AREAS_ACTOR,
  areasByCode,
  listUnitNames,
  getAreaOutline,
  listAreas,
  mapAreasVersion,
  pointsInArea,
  replaceMapAreas,
  unitsAt,
  type MapAreaInput,
} from './repository'
export { AREA_TABLES } from '../db/areas-schema'
export { distancesToAreas } from './repository'

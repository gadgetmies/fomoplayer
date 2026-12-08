import BPromise = require('bluebird')
import shared = require('fomoplayer_shared')
const pg = shared.db.pg
import sql from 'sql-template-strings'
const logger = shared.logger(__filename)

export type EntityType = 'artist' | 'label' | 'release' | 'track'

const ENTITY_NAME_COLUMN: Record<EntityType, string> = {
  artist: 'artist_name',
  label: 'label_name',
  release: 'release_name',
  track: 'track_title',
}

export const queryEntityName = async (entityType: EntityType, entityId: string | number) => {
  const nameColumn = ENTITY_NAME_COLUMN[entityType]
  if (!nameColumn) throw new Error(`Unsupported entity type: ${entityType}`)
  const parsedId = parseInt(String(entityId), 10)
  if (Number.isNaN(parsedId) || parsedId <= 0) throw new Error('Invalid entity id')
  const idColumn = `${entityType}_id`
  return BPromise.using(pg.getTransaction(), async (tx) => {
    const query = sql`SELECT `
    query.append(`${tx.escapeIdentifier(idColumn)} AS id, ${tx.escapeIdentifier(nameColumn)} AS name FROM ${tx.escapeIdentifier(entityType)} WHERE ${tx.escapeIdentifier(idColumn)} = `)
    query.append(sql`${parsedId}`)
    const [row] = await tx.queryRowsAsync<{ id: number; name: string }>(query)
    return row || null
  })
}

const ENTITY_SEARCH_CONFIG: Record<EntityType, { table: string; idColumn: string; nameColumn: string }> = {
  artist: { table: 'artist', idColumn: 'artist_id', nameColumn: 'artist_name' },
  label: { table: 'label', idColumn: 'label_id', nameColumn: 'label_name' },
  release: { table: 'release', idColumn: 'release_id', nameColumn: 'release_name' },
  track: { table: 'track', idColumn: 'track_id', nameColumn: 'track_title' },
}

export const searchEntitiesByName = async (entityType: EntityType, query: string | null | undefined, limit = 10) => {
  const cfg = ENTITY_SEARCH_CONFIG[entityType]
  if (!cfg) throw new Error(`Unsupported entity type: ${entityType}`)
  const trimmed = (query || '').trim()
  if (!trimmed) return []
  return BPromise.using(pg.getTransaction(), async (tx) => {
    const sqlQuery = sql`SELECT `
    sqlQuery.append(
      `${tx.escapeIdentifier(cfg.idColumn)} AS id, ${tx.escapeIdentifier(cfg.nameColumn)} AS name FROM ${tx.escapeIdentifier(cfg.table)} WHERE to_tsvector('simple', unaccent(${tx.escapeIdentifier(cfg.nameColumn)})) @@ websearch_to_tsquery('simple', unaccent(`,
    )
    sqlQuery.append(sql`${trimmed}`)
    sqlQuery.append(`)) ORDER BY LENGTH(${tx.escapeIdentifier(cfg.nameColumn)}) ASC LIMIT `)
    sqlQuery.append(sql`${limit}`)
    return tx.queryRowsAsync<{ id: number; name: string }>(sqlQuery)
  })
}

// `stores` (lower-case store names) limits the returned store rows the same way
// the follow lists are limited, so callers comparing the two see the same stores.
export interface EntityDetails {
  id: number
  name: string
  stores: { store: { id: number; name: string }; id: number; storeId: string; url: string }[]
}

export const queryEntityDetails = async (
  entityType: EntityType,
  entityId: string | number,
  stores: string[] | undefined = undefined,
) => {
  const parsedId = parseInt(String(entityId), 10)
  if (Number.isNaN(parsedId) || parsedId <= 0) throw new Error('Invalid entity id')
  return BPromise.using(pg.getTransaction(), async (tx) => {
    let query = sql`
--queryNameForEntity
SELECT `
    query.append(`
    ${tx.escapeIdentifier(`${entityType}_id`)} as id,
    ${tx.escapeIdentifier(`${entityType}_name`)} as name,
    COALESCE(JSON_AGG(JSON_BUILD_OBJECT(
      'store', JSON_BUILD_OBJECT(
        'id', store_id,
        'name', store_name
      ),
      'id', ${tx.escapeIdentifier(`store__${entityType}_id`)},
      'storeId', ${tx.escapeIdentifier(`store__${entityType}_store_id`)},
      'url', ${tx.escapeIdentifier(`store__${entityType}_url`)}
    )) FILTER (WHERE store_id IS NOT NULL AND (`)
    query.append(sql`${stores}::TEXT[] IS NULL OR LOWER(store_name) = ANY(${stores})`)
    query.append(`)), '[]') AS stores
FROM ${tx.escapeIdentifier(entityType)}
NATURAL LEFT JOIN ${tx.escapeIdentifier(`store__${entityType}`)}
NATURAL LEFT JOIN store
WHERE `)
    query.append(`${tx.escapeIdentifier(`${entityType}_id`)} = `)
    query.append(sql`${parsedId}
GROUP BY 1, 2
`)
    const res = await tx.queryRowsAsync<EntityDetails>(query)
    logger.info(`Results for queryNameForEntity`, res)
    const [details] = res
    return details
  })
}

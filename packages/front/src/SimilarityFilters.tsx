import React from 'react'
import './CartSearchControls.css'

/**
 * The filters of a similarity search ("Find similar" on a track or a cart): Unheard only and New artists only.
 * `testIdPrefix` names the checkboxes `<prefix>-unheard-only` and `<prefix>-new-only`.
 */
export interface SimilarityFiltersProps {
  onlyNew?: boolean
  newArtistsOnly?: boolean
  onChange: (changes: { onlyNew?: boolean; newArtistsOnly?: boolean }) => unknown
  testIdPrefix: string
}

const SimilarityFilters = ({ onlyNew, newArtistsOnly, onChange, testIdPrefix }: SimilarityFiltersProps) => (
  <span className="similarity-filters" role="group" aria-label="Filters">
    <label className="cart-search-control" title="Leave out tracks you have already listened to">
      <input
        type="checkbox"
        checked={Boolean(onlyNew)}
        data-testid={`${testIdPrefix}-unheard-only`}
        onChange={(e) => onChange({ onlyNew: e.target.checked })}
      />
      Unheard only
    </label>
    <label className="cart-search-control" title="Leave out tracks by artists you follow or have purchased from">
      <input
        type="checkbox"
        checked={Boolean(newArtistsOnly)}
        data-testid={`${testIdPrefix}-new-only`}
        onChange={(e) => onChange({ newArtistsOnly: e.target.checked })}
      />
      New artists only
    </label>
  </span>
)

export default SimilarityFilters

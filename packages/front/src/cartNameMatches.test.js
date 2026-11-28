import { cartNameMatches } from './cartNameMatches'

describe('cart popup search', () => {
  it('matches a cart whose name contains the text, ignoring case', () => {
    expect(cartNameMatches('Deep House Picks', 'house')).toBe(true)
    expect(cartNameMatches('Deep House Picks', 'HOUSE')).toBe(true)
  })

  it('does not match a cart whose name lacks the text', () => {
    expect(cartNameMatches('Deep House Picks', 'techno')).toBe(false)
  })

  it('matches every cart when the search is empty', () => {
    expect(cartNameMatches('Deep House Picks', '')).toBe(true)
    expect(cartNameMatches('Deep House Picks', undefined)).toBe(true)
  })

  it('matches every cart rather than failing when the search is not text', () => {
    expect(cartNameMatches('Deep House Picks', { target: { value: 'x' } })).toBe(true)
  })
})

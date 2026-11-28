import { RESTORE_WINDOW_MS, describeError, isNoise, mergeNotice, shouldRestore } from './frontErrors'

describe('restoring a failed part of the page', () => {
  it('restores a part that has not been restored before', () => {
    expect(shouldRestore({ lastRestoredAt: null, now: 1000 })).toBe(true)
  })

  it('does not restore a part that fails again soon after it was restored', () => {
    expect(shouldRestore({ lastRestoredAt: 1000, now: 1000 + RESTORE_WINDOW_MS - 1 })).toBe(false)
  })

  it('restores a part again once it has worked for a while', () => {
    expect(shouldRestore({ lastRestoredAt: 1000, now: 1000 + RESTORE_WINDOW_MS + 1 })).toBe(true)
  })
})

describe('errors that are browser noise', () => {
  it('ignores aborted requests', () => {
    expect(isNoise({ error: Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' }) })).toBe(
      true,
    )
  })

  it('ignores ResizeObserver loop messages', () => {
    expect(isNoise({ message: 'ResizeObserver loop completed with undelivered notifications.' })).toBe(true)
  })

  it('ignores cross-origin script errors without detail', () => {
    expect(isNoise({ message: 'Script error.' })).toBe(true)
  })

  it('reports app errors', () => {
    expect(isNoise({ error: new TypeError("Cannot read properties of undefined (reading 'id')") })).toBe(false)
  })
})

describe('the error notice', () => {
  it('says what failed', () => {
    expect(describeError(new Error('Request failed'))).toBe('Something went wrong: Request failed')
    expect(describeError(undefined)).toBe('Something went wrong')
  })

  it('counts a repeated message instead of adding another notice', () => {
    const first = mergeNotice(null, { message: 'The track list hit an error and was restored.' }, 1)
    const second = mergeNotice(first, { message: 'The track list hit an error and was restored.' }, 2)
    expect(second).toEqual({ id: 2, message: first.message, count: 2, offerReload: false })
  })

  it('keeps an offered reload when the message repeats', () => {
    const first = mergeNotice(null, { message: 'x', offerReload: true }, 1)
    expect(mergeNotice(first, { message: 'x' }, 2).offerReload).toBe(true)
  })

  it('replaces the notice for a different message', () => {
    const first = mergeNotice(null, { message: 'x' }, 1)
    expect(mergeNotice(first, { message: 'y' }, 2)).toEqual({ id: 2, message: 'y', count: 1, offerReload: false })
  })
})

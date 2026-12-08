export const events = {
  SEARCH: 'search',
}

export const subscribe = (eventName: string, listener: EventListener): void => {
  document.addEventListener(eventName, listener)
}

export const unsubscribe = (eventName: string, listener: EventListener): void => {
  document.removeEventListener(eventName, listener)
}

const publish = (eventName: string, data: unknown): void => {
  const event = new CustomEvent(eventName, { detail: data })
  document.dispatchEvent(event)
}

export const search = (details: unknown): void => {
  publish(events.SEARCH, details)
}

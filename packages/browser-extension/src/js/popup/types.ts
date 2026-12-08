export interface StorePanelProps {
  setRunning: (running: boolean) => void | Promise<void>
  running?: boolean
  cartPushBusy: boolean
  appUrl: string
  operationStatus?: string
  operationProgress?: number
  isCurrent: boolean
}

export interface ErrorMessage {
  type?: string
  message?: string
  stack?: string
}

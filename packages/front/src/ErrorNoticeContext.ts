import React from 'react'

// Raises the error notice below the top bar: `showErrorNotice({ message, offerReload })`. Provided by App; any
// component can use it to report a failure it caught instead of alert() or only a console log.
export interface ErrorNoticeRequest {
  message: string
  offerReload?: boolean
}

export type ShowErrorNotice = (notice: ErrorNoticeRequest) => void

const ErrorNoticeContext = React.createContext<ShowErrorNotice>(() => {})

export const useErrorNotice = () => React.useContext(ErrorNoticeContext)

export default ErrorNoticeContext

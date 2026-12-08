import React, { useEffect, useState } from 'react'
import { isMobile } from 'react-device-detect'

let closePreviousFn: (() => void) | undefined

/*
NOTICE: Do not use padding in the style property or in the classes defined in className as those
will break the open on hover functionality. If you need padding, add that using a wrapping element.
 */

interface GlobalClickHandlerArgs {
  e: React.SyntheticEvent
  open: boolean | undefined
  setOpen: (open: boolean) => void
  onOpenChanged?: (open: boolean) => void
  closePrevious: () => void
}

const globalClickHandler = ({ e, open: isOpen, setOpen, onOpenChanged, closePrevious }: GlobalClickHandlerArgs) => {
  if (!isOpen) {
    closePreviousFn ? closePreviousFn() : ''
    closePreviousFn = closePrevious
  }

  if (!onOpenChanged) {
    setOpen(!isOpen)
    e.stopPropagation()
    e.preventDefault()
  } else {
    onOpenChanged(!isOpen)
  }
}

// A popup opened from a track row is rendered inside the row, and on a phone the row swipes (mark heard, accept or
// reject) on a sideways drag. Touches on the popup and on the overlay behind it belong to the popup, so they stop here
// instead of bubbling to the row (or to the track list's pull-to-refresh). Only bubbling is stopped, not the browser's
// default action, so scrolling and tapping inside the popup keep working.
const stopTouchPropagation = (e: React.SyntheticEvent) => e.stopPropagation()
const touchHandlers = {
  onTouchStart: stopTouchPropagation,
  onTouchMove: stopTouchPropagation,
  onTouchEnd: stopTouchPropagation,
  onTouchCancel: stopTouchPropagation,
}

export interface PopupProps {
  open?: boolean
  popupStyle?: React.CSSProperties
  children?: React.ReactNode
  style?: React.CSSProperties
  className?: string
  popupClassName?: string
  anchor?: React.ReactNode
  disabled?: boolean
  onOpenChanged?: (open: boolean) => void
  openOnHover?: boolean
  popupAbove?: boolean
}

const Popup = ({
  open: defaultOpen,
  popupStyle,
  children,
  style,
  className,
  popupClassName,
  anchor,
  disabled,
  onOpenChanged,
  openOnHover: openOnHoverProp,
  popupAbove,
}: PopupProps) => {
  const openOnHover = openOnHoverProp === undefined ? !isMobile : openOnHoverProp
  const [open, setOpen] = useState<boolean | undefined>(defaultOpen)
  useEffect(() => {
    setOpen(defaultOpen)
  }, [defaultOpen])
  const clickHandler = (e: React.SyntheticEvent) =>
    openOnHover !== true &&
    globalClickHandler({
      e,
      open,
      setOpen,
      onOpenChanged,
      closePrevious: () => {
        setOpen(false)
        onOpenChanged && onOpenChanged(false)
      },
    })

  return (
    <>
      <div
        className={`popup_container ${openOnHover === true ? 'popup_container--open-on-hover' : ''} ${open ? 'popup--open' : ''} ${className || ''}`}
        style={style}
      >
        <span className={'popup-anchor'} onClick={clickHandler} onDoubleClick={clickHandler}>
          {anchor}
        </span>
        {!disabled && (openOnHover || open) && (
          <div
            className={`popup_content ${popupClassName || ''} ${popupAbove ? 'popup_content__above' : ''}`}
            style={popupStyle}
            {...touchHandlers}
          >
            {children}
          </div>
        )}
      </div>
      <div className="popup_overlay" onClick={clickHandler} onDoubleClick={clickHandler} {...touchHandlers} />
    </>
  )
}

export default Popup

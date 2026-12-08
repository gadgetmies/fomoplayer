import React from 'react'
import Popup from './Popup'

interface DropDownProps {
  disabled?: boolean
  className?: string
  style?: React.CSSProperties
  open?: boolean
  openOnHover?: boolean
  onOpenChanged?: (open: boolean) => void
  anchor?: React.ReactNode
  popupClassName?: string
  popupStyle?: React.CSSProperties
  popupAbove?: boolean
  children?: React.ReactNode
}

const DropDown = (props: DropDownProps) => {
  return (
    <Popup
      disabled={props.disabled}
      className={props.className}
      style={props.style}
      open={props.open}
      openOnHover={props.openOnHover}
      onOpenChanged={props.onOpenChanged}
      anchor={props.anchor}
      popupClassName={props.popupClassName}
      popupStyle={props.popupStyle}
      popupAbove={props.popupAbove}
    >
      {!props.disabled && props.children}
    </Popup>
  )
}

export default DropDown

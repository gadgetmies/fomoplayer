import './buttons.css'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { IconProp } from '@fortawesome/fontawesome-svg-core'
import React from 'react'

interface PushButtonProps {
  disabled?: boolean
  className?: string
  styles: string
  onClick: (e: React.MouseEvent<HTMLButtonElement>, ...rest: unknown[]) => unknown
  icon: IconProp
  label?: React.ReactNode
}

const PushButton = (props: PushButtonProps) => (
  <button
    disabled={props.disabled}
    className={`${props.className} button button-push_button cart-button ${props.styles
      .split(' ')
      .map((style) => `button-push_button-${style}`)
      .join(' ')}`}
    onClick={(e, ...rest) => {
      e.stopPropagation()
      return props.onClick(e, ...rest)
    }}
  >
    <FontAwesomeIcon icon={props.icon} className="button-push_button_icon" />
    &nbsp;
    {props.label}
  </button>
)

export default PushButton

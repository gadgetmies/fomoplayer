import React from 'react'
import { NavLink, type NavLinkProps } from 'react-router-dom'
import * as R from 'ramda'
import './buttons.css'

interface MenuNavButtonProps extends Omit<NavLinkProps, 'onClick' | 'onFocus'> {
  selected?: boolean
  icon?: React.ReactNode
  label?: React.ReactNode
  disabled?: boolean
  onClick?: () => void
  onFocus?: () => void
  'data-onboarding-id'?: string
}

export default (props: MenuNavButtonProps) => (
  <NavLink
    className={`no-style-link button button-top_bar_button ${props.selected ? 'button-top_bar_button--selected' : ''}`}
    onFocus={(e) => {
      e.target.blur()
      props.onFocus && props.onFocus()
    }}
    {...R.omit(['className', 'icon', 'onFocus'], props)}
    style={{ display: 'flex', justifyContent: 'center' }}
    onClick={(e) => {
      if (props.onClick) {
        props.onClick()
      }
      if (props.disabled || props.to === '') {
        e.preventDefault()
      }
    }}
  >
    <span className="button-top_bar_button_icon">{props.icon}</span>
    <span className="button-top_bar_button_label">{props.label}</span>
  </NavLink>
)
